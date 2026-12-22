import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type AttemptAnswerRow,
  attemptAnswers,
  type ExamAttemptRow,
  examAttempts,
  examQuestions,
  questions,
} from './exam.schema.js';

export interface QueueFilter {
  examId?: string;
  state: 'pending' | 'marked';
  offset: number;
  limit: number;
}

export interface QueueRow {
  answer: AttemptAnswerRow;
  attempt: ExamAttemptRow;
  question: {
    id: string;
    body: string;
    imageRef: string | null;
    explanation: string | null;
  };
  points: number;
}

/**
 * Data access for marking written answers (M3.3a), in the acting workspace's scope. Written
 * answers of submitted attempts only; the question must still be in the exam to be marked.
 */
@Injectable()
export class GradingRepository {
  private where(filter: { examId?: string; state: 'pending' | 'marked' }): SQL {
    const conditions: SQL[] = [
      eq(questions.kind, 'ESSAY'),
      isNotNull(examAttempts.submittedAt),
      filter.state === 'pending'
        ? isNull(attemptAnswers.earned)
        : isNotNull(attemptAnswers.gradedAt),
    ];
    if (filter.examId) conditions.push(eq(examAttempts.examId, filter.examId));
    return and(...conditions)!;
  }

  private base(tx: Tx) {
    return tx
      .select({
        answer: attemptAnswers,
        attempt: examAttempts,
        question: {
          id: questions.id,
          body: questions.body,
          imageRef: questions.imageRef,
          explanation: questions.explanation,
        },
        points: examQuestions.points,
      })
      .from(attemptAnswers)
      .innerJoin(examAttempts, eq(examAttempts.id, attemptAnswers.attemptId))
      .innerJoin(questions, eq(questions.id, attemptAnswers.questionId))
      .innerJoin(
        examQuestions,
        and(
          eq(examQuestions.examId, examAttempts.examId),
          eq(examQuestions.questionId, attemptAnswers.questionId),
        ),
      );
  }

  /** Waiting answers oldest first, so nobody waits long; marked ones newest first. */
  async queue(tx: Tx, filter: QueueFilter): Promise<QueueRow[]> {
    return this.base(tx)
      .where(this.where(filter))
      .orderBy(
        ...(filter.state === 'pending'
          ? [asc(examAttempts.submittedAt), asc(attemptAnswers.id)]
          : [desc(attemptAnswers.gradedAt), desc(attemptAnswers.id)]),
      )
      .limit(filter.limit)
      .offset(filter.offset);
  }

  async total(tx: Tx, filter: { examId?: string; state: 'pending' | 'marked' }): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(attemptAnswers)
      .innerJoin(examAttempts, eq(examAttempts.id, attemptAnswers.attemptId))
      .innerJoin(questions, eq(questions.id, attemptAnswers.questionId))
      .innerJoin(
        examQuestions,
        and(
          eq(examQuestions.examId, examAttempts.examId),
          eq(examQuestions.questionId, attemptAnswers.questionId),
        ),
      )
      .where(this.where(filter));
    return row?.n ?? 0;
  }

  /** Exams with answers waiting, and how many. */
  async waitingByExam(tx: Tx): Promise<{ examId: string; pending: number }[]> {
    return tx
      .select({ examId: examAttempts.examId, pending: count() })
      .from(attemptAnswers)
      .innerJoin(examAttempts, eq(examAttempts.id, attemptAnswers.attemptId))
      .innerJoin(questions, eq(questions.id, attemptAnswers.questionId))
      .innerJoin(
        examQuestions,
        and(
          eq(examQuestions.examId, examAttempts.examId),
          eq(examQuestions.questionId, attemptAnswers.questionId),
        ),
      )
      .where(this.where({ state: 'pending' }))
      .groupBy(examAttempts.examId);
  }

  /** One written answer of a submitted attempt, with its attempt locked for the new marks. */
  async forMarking(tx: Tx, answerId: string): Promise<QueueRow | undefined> {
    const [row] = await this.base(tx)
      .where(
        and(
          eq(attemptAnswers.id, answerId),
          eq(questions.kind, 'ESSAY'),
          isNotNull(examAttempts.submittedAt),
        ),
      )
      .for('update', { of: examAttempts });
    return row;
  }

  async mark(
    tx: Tx,
    answerId: string,
    data: { earned: number; note: string | null; gradedByUserId: string },
  ): Promise<AttemptAnswerRow> {
    const [row] = await tx
      .update(attemptAnswers)
      .set({ ...data, gradedAt: new Date() })
      .where(eq(attemptAnswers.id, answerId))
      .returning();
    return row;
  }

  async rescore(
    tx: Tx,
    attemptId: string,
    data: { score: number; pendingEssays: number },
  ): Promise<void> {
    await tx.update(examAttempts).set(data).where(eq(examAttempts.id, attemptId));
  }
}
