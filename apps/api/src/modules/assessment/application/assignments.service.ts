import { HttpStatus, Injectable } from '@nestjs/common';
import type { AssignmentDetail, assignmentSettingsSchema } from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { type ExamItem, OutlineItems } from '../../content/application/outline-items.service.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { AttemptRepository } from '../infrastructure/attempt.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import type { AssignmentRow } from '../infrastructure/exam.schema.js';
import { ExamItemsAdapter } from './exam-items.adapter.js';

type AssignmentSettings = z.output<typeof assignmentSettingsSchema>;

/**
 * The teacher's side of an assignment (M3.5a): its settings. A questions assignment (M3.5b) keeps
 * its questions in an exam keyed by the same item, edited like an exam's; its marks are theirs.
 * The type changes only while nothing is handed in. Like exams, every change locks the
 * course first, so an assignment is never changed while it is moved or deleted. Permissions are
 * checked by the controller.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AssignmentRepository,
    private readonly exams: ExamRepository,
    private readonly attempts: AttemptRepository,
    private readonly summaries: ExamItemsAdapter,
    private readonly items: OutlineItems,
    private readonly audit: AuditLogWriter,
  ) {}

  async get(id: string): Promise<AssignmentDetail> {
    return this.database.transaction(async (tx) => {
      const { found, assignment } = await this.assignment(tx, id, false);
      return this.detail(tx, found, assignment);
    });
  }

  async updateSettings(id: string, input: AssignmentSettings): Promise<AssignmentDetail> {
    return this.database.transaction(async (tx) => {
      const { found, assignment } = await this.assignment(tx, id, true);
      if (assignment.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: assignment.version },
        });
      }
      if (input.type !== assignment.type) {
        if (await this.repo.hasWork(tx, id)) {
          throw new AppError('ASSIGNMENT_TYPE_LOCKED', HttpStatus.CONFLICT);
        }
        // Questions live in an exam of the same item; kept if the type goes back and forth.
        if (input.type === 'QUESTIONS' && !(await this.exams.findExam(tx, id))) {
          await this.exams.insertExam(tx, { lessonId: id, workspaceId: assignment.workspaceId });
        }
      }
      const item = await this.items.retitle(tx, found.item, {
        title: input.title,
        description: input.instructions || null,
      });
      const updated = await this.repo.updateAssignment(tx, id, {
        type: input.type,
        // A questions assignment's marks are its questions' points.
        maxScore: input.type === 'QUESTIONS' ? assignment.maxScore : input.maxScore,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        acceptLate: input.acceptLate,
        version: assignment.version + 1,
      });
      if (updated.type === 'QUESTIONS') {
        await this.attempts.setOpenDeadlines(tx, id, updated.dueAt, updated.acceptLate);
      }
      await this.items.touch(tx, found.course.id);
      await this.audit.record(tx, {
        action: 'assessment.assignment.settings',
        entityType: 'assignment',
        entityId: id,
        before: settingsOf(assignment),
        after: settingsOf(updated),
      });
      return this.detail(tx, { ...found, item }, updated);
    });
  }

  private async assignment(
    tx: Tx,
    id: string,
    lock: boolean,
  ): Promise<{ found: ExamItem; assignment: AssignmentRow }> {
    const found = await this.items.assignment(tx, id, lock);
    const assignment = found && (await this.repo.findAssignment(tx, id));
    if (!found || !assignment) throw new AppError('ASSIGNMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return { found, assignment };
  }

  private async detail(
    tx: Tx,
    found: ExamItem,
    assignment: AssignmentRow,
  ): Promise<AssignmentDetail> {
    const id = assignment.lessonId;
    const counts = (
      await (assignment.type === 'QUESTIONS'
        ? this.repo.answerCounts(tx, [id])
        : this.repo.counts(tx, [id]))
    ).get(id) ?? { total: 0, waiting: 0, marked: 0, late: 0 };
    const info = (await this.summaries.assignmentSummaries(tx, [id])).get(id)!;
    return {
      id,
      courseId: found.course.id,
      courseTitle: found.course.title,
      unitTitle: found.unitTitle,
      item: this.items.outline(found.item, null, info),
      type: assignment.type,
      instructions: found.item.description ?? '',
      maxScore: info.maxScore,
      dueAt: assignment.dueAt?.toISOString() ?? null,
      acceptLate: assignment.acceptLate,
      version: assignment.version,
      typeLocked: await this.repo.hasWork(tx, id),
      handIns: counts,
    };
  }
}

function settingsOf(a: AssignmentRow) {
  return {
    type: a.type,
    maxScore: a.maxScore,
    dueAt: a.dueAt?.toISOString() ?? null,
    acceptLate: a.acceptLate,
  };
}
