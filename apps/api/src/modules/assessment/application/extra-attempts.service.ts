import { HttpStatus, Injectable } from '@nestjs/common';
import { EXTRA_ATTEMPT_LIMITS, type ExtraAttempt, type extraAttemptSchema } from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { windowState, withExtraAttempts } from '../domain/grading.js';
import { AttemptRepository } from '../infrastructure/attempt.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import type { ExtraAttemptRow } from '../infrastructure/exam.schema.js';
import { ExtraAttemptRepository } from '../infrastructure/extra-attempt.repository.js';

type Input = z.output<typeof extraAttemptSchema>;

/**
 * Extra attempts for one student (M4.4b, D94): more tries at an exam, with a reason, and a
 * closing time of their own once the exam has closed. The student is told; the team's activity
 * keeps it. Runs in the workspace route's scope.
 */
@Injectable()
export class ExtraAttemptsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly items: OutlineItems,
    private readonly exams: ExamRepository,
    private readonly attempts: AttemptRepository,
    private readonly extras: ExtraAttemptRepository,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
  ) {}

  async grant(examId: string, input: Input): Promise<ExtraAttempt> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const found = await this.items.exam(tx, examId);
      const settings = found && (await this.exams.findExam(tx, examId));
      if (!found || !settings) throw new AppError('EXAM_NOT_FOUND', HttpStatus.NOT_FOUND);
      const target = { kind: 'COURSE' as const, id: found.course.id };
      if (!(await this.holdings.holding(tx, input.studentId, target))) {
        throw new AppError('EXTRA_ATTEMPT_NOT_HELD', HttpStatus.CONFLICT);
      }
      await this.extras.lock(tx, examId, input.studentId);
      const tries = await this.attempts.attemptsOf(tx, examId, input.studentId);
      // Asked for the right answers (D90): another try would mean nothing.
      if (tries.some((t) => t.answersSeenAt)) {
        throw new AppError('EXTRA_ATTEMPT_ANSWERS_SEEN', HttpStatus.CONFLICT);
      }
      const before = await this.extras.of(tx, examId, input.studentId);
      const given = before.reduce((n, e) => n + e.attempts, 0);
      if (given + input.attempts > EXTRA_ATTEMPT_LIMITS.perExam) {
        throw new AppError('EXTRA_ATTEMPT_LIMIT', HttpStatus.CONFLICT, {
          extensions: {
            limit: EXTRA_ATTEMPT_LIMITS.perExam,
            left: EXTRA_ATTEMPT_LIMITS.perExam - given,
          },
        });
      }
      const closesAt = input.closesAt ? new Date(input.closesAt) : null;
      const seen = withExtraAttempts(settings, [...before, { attempts: input.attempts, closesAt }]);
      if (windowState(seen, new Date()) === 'CLOSED') {
        throw new AppError('EXTRA_ATTEMPT_NEEDS_CLOSE', HttpStatus.CONFLICT);
      }
      const row = await this.extras.insert(tx, {
        workspaceId: member.workspaceId,
        examId,
        studentUserId: input.studentId,
        attempts: input.attempts,
        closesAt,
        reason: input.reason,
        grantedByUserId: member.userId,
      });
      await this.notifier.notify(tx, [input.studentId], member.workspaceId, {
        kind: 'EXTRA_ATTEMPT',
        params: { title: found.item.title, attempts: input.attempts },
        link: `/t/{slug}/c/${found.course.id}/e/${examId}`,
      });
      await this.audit.record(tx, {
        action: 'assessment.attempt.grant',
        entityType: 'student',
        entityId: input.studentId,
        after: { exam: found.item.title, attempts: input.attempts, reason: input.reason },
      });
      const names = await this.accounts.findMany(tx, [member.userId]);
      return view(row, { title: found.item.title, courseId: found.course.id }, names);
    });
  }

  /** Everything given to a student here, newest first. */
  async ofStudent(studentId: string): Promise<ExtraAttempt[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const rows = await this.extras.ofStudent(tx, workspaceId, studentId);
      const names = await this.accounts.findMany(
        tx,
        rows.map((r) => r.row.grantedByUserId),
      );
      return rows.map((r) => view(r.row, r, names));
    });
  }
}

function view(
  row: ExtraAttemptRow,
  exam: { title: string; courseId: string },
  names: Map<string, { fullName: string }>,
): ExtraAttempt {
  return {
    id: row.id,
    exam: { id: row.examId, title: exam.title, courseId: exam.courseId },
    attempts: row.attempts,
    closesAt: row.closesAt?.toISOString() ?? null,
    reason: row.reason,
    by: { id: row.grantedByUserId, name: names.get(row.grantedByUserId)?.fullName ?? '' },
    createdAt: row.createdAt.toISOString(),
  };
}
