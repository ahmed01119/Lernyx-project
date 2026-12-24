import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type gradeAnswerSchema,
  GRADING_PAGE_SIZE,
  type GradingItem,
  type GradingPage,
  type gradingQuerySchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { GradingRepository, type QueueRow } from '../infrastructure/grading.repository.js';

type GradingQuery = z.output<typeof gradingQuerySchema>;
type GradeAnswer = z.output<typeof gradeAnswerSchema>;

/**
 * The teacher's queue of written answers (M3.3a, D88). Marking one adds its marks to the attempt
 * and settles whether it passed; marking it again replaces the earlier marks. Permissions are
 * checked by the controller.
 */
@Injectable()
export class GradingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: GradingRepository,
    private readonly items: OutlineItems,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    private readonly notifier: Notifier,
  ) {}

  async queue(query: GradingQuery): Promise<GradingPage> {
    return this.database.transaction(async (tx) => {
      const filter = { examId: query.examId, state: query.state };
      const [rows, total, waiting] = [
        await this.repo.queue(tx, {
          ...filter,
          limit: GRADING_PAGE_SIZE,
          offset: (query.page - 1) * GRADING_PAGE_SIZE,
        }),
        await this.repo.total(tx, filter),
        await this.repo.waitingByExam(tx),
      ];
      const titles = await this.items.examTitles(tx, [
        ...waiting.map((w) => w.examId),
        ...rows.map((r) => r.attempt.examId),
      ]);
      return {
        exams: waiting
          .flatMap((w) => {
            const t = titles.get(w.examId);
            return t
              ? [{ id: w.examId, title: t.title, courseTitle: t.courseTitle, pending: w.pending }]
              : [];
          })
          .sort((a, b) => b.pending - a.pending),
        items: await this.toItems(tx, rows, titles),
        total,
        page: query.page,
        pageSize: GRADING_PAGE_SIZE,
      };
    });
  }

  async grade(answerId: string, input: GradeAnswer): Promise<GradingItem> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.repo.forMarking(tx, answerId);
      if (!row) throw new AppError('ANSWER_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (input.earned > row.points) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'earned', code: 'TOO_HIGH' }],
        });
      }
      const before = row.answer.earned;
      const answer = await this.repo.mark(tx, answerId, {
        earned: input.earned,
        note: input.note || null,
        gradedByUserId: actor.userId,
      });
      // The attempt's marks move by the difference; a first marking leaves one fewer waiting.
      const score = (row.attempt.score ?? 0) - (before ?? 0) + input.earned;
      const pendingEssays = Math.max(0, row.attempt.pendingEssays - (before === null ? 1 : 0));
      await this.repo.rescore(tx, row.attempt.id, { score, pendingEssays });
      await this.audit.record(tx, {
        action: 'assessment.answer.grade',
        entityType: 'exam_attempt',
        entityId: row.attempt.id,
        before: { questionId: row.question.id, earned: before },
        after: { questionId: row.question.id, earned: input.earned },
      });
      const titles = await this.items.examTitles(tx, [row.attempt.examId]);
      // The last written answer of a sent attempt is marked: the student's mark is complete.
      if (before === null && pendingEssays === 0 && row.attempt.submittedAt) {
        await this.notifier.notify(tx, [row.attempt.studentUserId], actor.workspaceId, {
          kind: 'ATTEMPT_GRADED',
          params: { title: titles.get(row.attempt.examId)?.title ?? '' },
          link: '/learn/results',
          groupKey: `attempt:${row.attempt.id}`,
        });
      }
      const [item] = await this.toItems(
        tx,
        [{ ...row, answer, attempt: { ...row.attempt, score, pendingEssays } }],
        titles,
      );
      return item;
    });
  }

  private async toItems(
    tx: Tx,
    rows: QueueRow[],
    titles: Map<string, { title: string; courseTitle: string }>,
  ): Promise<GradingItem[]> {
    const people = await this.accounts.findMany(tx, [
      ...rows.map((r) => r.attempt.studentUserId),
      ...rows.flatMap((r) => (r.answer.gradedByUserId ? [r.answer.gradedByUserId] : [])),
    ]);
    return rows.map((r) => ({
      answerId: r.answer.id,
      attemptId: r.attempt.id,
      examId: r.attempt.examId,
      examTitle: titles.get(r.attempt.examId)?.title ?? '',
      courseTitle: titles.get(r.attempt.examId)?.courseTitle ?? '',
      student: {
        id: r.attempt.studentUserId,
        name: people.get(r.attempt.studentUserId)?.fullName ?? '',
      },
      attemptNumber: r.attempt.number,
      submittedAt: r.attempt.submittedAt!.toISOString(),
      question: {
        id: r.question.id,
        body: r.question.body,
        imageUrl: r.question.imageRef ? this.photos.url(r.question.imageRef) : null,
        points: r.points,
        explanation: r.question.explanation,
      },
      text: r.answer.text ?? '',
      earned: r.answer.earned,
      note: r.answer.note,
      gradedAt: r.answer.gradedAt?.toISOString() ?? null,
      gradedBy: r.answer.gradedByUserId
        ? (people.get(r.answer.gradedByUserId)?.fullName ?? null)
        : null,
    }));
  }
}
