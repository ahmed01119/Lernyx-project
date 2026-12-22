import { Injectable } from '@nestjs/common';
import { ANSWER_GRACE_SECONDS } from '@edu/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { attemptAnswers, type ExamAttemptRow, examAttempts } from './exam.schema.js';

/** Data access for results (M3.3b): submitted attempts and their marks. */
@Injectable()
export class ResultsRepository {
  async finishedOf(tx: Tx, examId: string): Promise<ExamAttemptRow[]> {
    return tx
      .select()
      .from(examAttempts)
      .where(and(eq(examAttempts.examId, examId), isNotNull(examAttempts.submittedAt)))
      .orderBy(asc(examAttempts.submittedAt));
  }

  /** A student's submitted attempts in the workspace in scope. */
  async finishedOfStudent(tx: Tx, studentUserId: string): Promise<ExamAttemptRow[]> {
    return tx
      .select()
      .from(examAttempts)
      .where(
        and(eq(examAttempts.studentUserId, studentUserId), isNotNull(examAttempts.submittedAt)),
      )
      .orderBy(desc(examAttempts.submittedAt));
  }

  async marksOf(
    tx: Tx,
    attemptIds: string[],
  ): Promise<{ attemptId: string; questionId: string; earned: number | null }[]> {
    if (!attemptIds.length) return [];
    return tx
      .select({
        attemptId: attemptAnswers.attemptId,
        questionId: attemptAnswers.questionId,
        earned: attemptAnswers.earned,
      })
      .from(attemptAnswers)
      .where(inArray(attemptAnswers.attemptId, attemptIds));
  }

  /** Attempts of the exam left open past their time and its grace, to close before counting. */
  async expiredOpen(tx: Tx, examId: string): Promise<ExamAttemptRow[]> {
    return tx
      .select()
      .from(examAttempts)
      .where(
        and(
          eq(examAttempts.examId, examId),
          isNull(examAttempts.submittedAt),
          lt(examAttempts.deadlineAt, sql`now() - make_interval(secs => ${ANSWER_GRACE_SECONDS})`),
        ),
      );
  }
}
