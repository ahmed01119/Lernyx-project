import { Inject, Injectable, Logger } from '@nestjs/common';
import { type AssignmentOutlineInfo, type ExamOutlineInfo, passState } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { ExamItems } from '../../content/application/exam-items.port.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';

/** The course outline's view of exams and assignments (the content module's EXAM_ITEMS port). */
@Injectable()
export class ExamItemsAdapter implements ExamItems {
  private readonly logger = new Logger(ExamItemsAdapter.name);

  constructor(
    private readonly repo: ExamRepository,
    private readonly assignments: AssignmentRepository,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  async create(
    tx: Tx,
    item: { lessonId: string; workspaceId: string; kind: 'EXAM' | 'ASSIGNMENT' },
  ): Promise<void> {
    const row = { lessonId: item.lessonId, workspaceId: item.workspaceId };
    if (item.kind === 'EXAM') await this.repo.insertExam(tx, row);
    else await this.assignments.insertAssignment(tx, row);
  }

  async assignmentSummaries(
    tx: Tx,
    lessonIds: string[],
  ): Promise<Map<string, AssignmentOutlineInfo>> {
    const found = await this.assignments.findAssignments(tx, lessonIds);
    const counts = await this.assignments.counts(
      tx,
      found.map((a) => a.lessonId),
    );
    return new Map(
      found.map((a) => [
        a.lessonId,
        {
          type: a.type,
          dueAt: a.dueAt?.toISOString() ?? null,
          maxScore: a.maxScore,
          waiting: counts.get(a.lessonId)?.waiting ?? 0,
        },
      ]),
    );
  }

  async handInFiles(tx: Tx, lessonIds: string[]): Promise<string[]> {
    return this.assignments.fileIdsOf(tx, lessonIds);
  }

  async summaries(tx: Tx, lessonIds: string[]): Promise<Map<string, ExamOutlineInfo>> {
    const found = await this.repo.findExams(tx, lessonIds);
    const totals = await this.repo.totals(
      tx,
      found.map((e) => e.lessonId),
    );
    return new Map(
      found.map((e) => [
        e.lessonId,
        {
          questionCount: totals.get(e.lessonId)?.questionCount ?? 0,
          totalPoints: totals.get(e.lessonId)?.totalPoints ?? 0,
          durationMinutes: e.durationMinutes,
          afterMediaId: e.afterMediaId,
        },
      ]),
    );
  }

  async finished(tx: Tx, userId: string, lessonIds: string[]): Promise<Set<string>> {
    const rows = await this.repo.submittedBy(tx, userId, lessonIds);
    return new Set([
      ...rows
        .filter(
          (r) => passState(r.score ?? 0, r.maxScore ?? 0, r.pendingEssays, r.passPercent) !== false,
        )
        .map((r) => r.examId),
      ...(await this.assignments.handedIn(tx, userId, lessonIds)),
    ]);
  }

  async release(tx: Tx, lessonIds: string[]): Promise<string[]> {
    return this.repo.deleteQuestions(tx, await this.repo.questionIdsOf(tx, lessonIds));
  }

  async removeImages(refs: string[]): Promise<void> {
    for (const ref of refs) {
      await this.photos.remove(ref).catch((error: unknown) => {
        this.logger.warn(`Could not remove question picture ${ref}: ${String(error)}`);
      });
    }
  }
}
