import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type AttemptAnswerRow,
  attemptAnswers,
  type ExamAttemptRow,
  examAttempts,
} from './exam.schema.js';

type NewAttempt = Pick<
  ExamAttemptRow,
  | 'workspaceId'
  | 'examId'
  | 'studentUserId'
  | 'number'
  | 'questionOrder'
  | 'optionOrder'
  | 'startedAt'
  | 'deadlineAt'
>;

export interface AnswerInput {
  questionId: string;
  optionIds: string[];
  answer: boolean | null;
  text: string;
}

/** Data access for attempts and their answers, in the teacher's workspace scope (M3.2). */
@Injectable()
export class AttemptRepository {
  /**
   * Serialises one student's starts of one exam (two tabs, two taps), until the transaction ends.
   */
  async lockStudent(tx: Tx, examId: string, userId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${examId}:${userId}`}, 0))`,
    );
  }

  async attemptsOf(tx: Tx, examId: string, userId: string): Promise<ExamAttemptRow[]> {
    return tx
      .select()
      .from(examAttempts)
      .where(and(eq(examAttempts.examId, examId), eq(examAttempts.studentUserId, userId)))
      .orderBy(asc(examAttempts.number));
  }

  async findAttempt(tx: Tx, id: string, lock = false): Promise<ExamAttemptRow | undefined> {
    const query = tx.select().from(examAttempts).where(eq(examAttempts.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  async insertAttempt(tx: Tx, data: NewAttempt): Promise<ExamAttemptRow> {
    const [row] = await tx.insert(examAttempts).values(data).returning();
    return row;
  }

  async answersOf(tx: Tx, attemptId: string): Promise<AttemptAnswerRow[]> {
    return tx.select().from(attemptAnswers).where(eq(attemptAnswers.attemptId, attemptId));
  }

  /** Saves answers, each replacing the one saved for its question. */
  async saveAnswers(
    tx: Tx,
    attempt: { id: string; workspaceId: string },
    answers: AnswerInput[],
  ): Promise<void> {
    if (!answers.length) return;
    await tx
      .insert(attemptAnswers)
      .values(
        answers.map((a) => ({
          workspaceId: attempt.workspaceId,
          attemptId: attempt.id,
          questionId: a.questionId,
          optionIds: a.optionIds,
          answer: a.answer,
          text: a.text || null,
        })),
      )
      .onConflictDoUpdate({
        target: [attemptAnswers.attemptId, attemptAnswers.questionId],
        set: {
          optionIds: sql`excluded.option_ids`,
          answer: sql`excluded.answer`,
          text: sql`excluded.text`,
        },
      });
  }

  async setEarned(tx: Tx, answerId: string, earned: number): Promise<void> {
    await tx.update(attemptAnswers).set({ earned }).where(eq(attemptAnswers.id, answerId));
  }

  async finish(
    tx: Tx,
    id: string,
    data: Pick<ExamAttemptRow, 'submittedAt' | 'byTimer' | 'score' | 'maxScore' | 'pendingEssays'>,
  ): Promise<ExamAttemptRow> {
    const [row] = await tx
      .update(examAttempts)
      .set(data)
      .where(eq(examAttempts.id, id))
      .returning();
    return row;
  }

  /**
   * Opens a sent attempt of a questions assignment again (M3.5b): its marks are cleared, to be
   * worked out again when it is sent. Only while no written answer is marked by the teacher.
   */
  async reopen(tx: Tx, id: string, deadlineAt: Date | null): Promise<ExamAttemptRow> {
    await tx.update(attemptAnswers).set({ earned: null }).where(eq(attemptAnswers.attemptId, id));
    const [row] = await tx
      .update(examAttempts)
      .set({
        submittedAt: null,
        byTimer: false,
        score: null,
        maxScore: null,
        pendingEssays: 0,
        deadlineAt,
        // Counts the sends; above 1 marks answers being changed.
        number: sql`${examAttempts.number} + 1`,
      })
      .where(eq(examAttempts.id, id))
      .returning();
    return row;
  }

  /** Whether the teacher has marked any written answer of the attempt. */
  async teacherMarked(tx: Tx, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: attemptAnswers.id })
      .from(attemptAnswers)
      .where(and(eq(attemptAnswers.attemptId, id), isNotNull(attemptAnswers.gradedByUserId)))
      .limit(1);
    return !!row;
  }

  /** Records that the student asked for the right answers (D90), on this attempt. */
  async markSeen(tx: Tx, id: string, at: Date): Promise<void> {
    await tx.update(examAttempts).set({ answersSeenAt: at }).where(eq(examAttempts.id, id));
  }

  /**
   * Keeps the deadlines of a questions assignment's open attempts in step with its due time
   * (M3.5b): answers being changed after a send (`number` above 1) are sent at the due time, and
   * so are first answers when late ones are closed.
   */
  async setOpenDeadlines(
    tx: Tx,
    examId: string,
    dueAt: Date | null,
    acceptLate: boolean,
  ): Promise<void> {
    const open = and(eq(examAttempts.examId, examId), isNull(examAttempts.submittedAt));
    await tx
      .update(examAttempts)
      .set({ deadlineAt: dueAt })
      .where(and(open, gt(examAttempts.number, 1)));
    await tx
      .update(examAttempts)
      .set({ deadlineAt: acceptLate ? null : dueAt })
      .where(and(open, eq(examAttempts.number, 1)));
  }

  async addAway(tx: Tx, id: string): Promise<void> {
    await tx
      .update(examAttempts)
      .set({ awayCount: sql`${examAttempts.awayCount} + 1` })
      .where(eq(examAttempts.id, id));
  }

  /** Finished attempts of an exam, by every student. */
  async finishedCount(tx: Tx, examId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(examAttempts)
      .where(and(eq(examAttempts.examId, examId), isNotNull(examAttempts.submittedAt)));
    return row?.n ?? 0;
  }
}
