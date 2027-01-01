import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, max, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type ExamQuestionRow,
  type ExamRow,
  examAttempts,
  examQuestions,
  exams,
  type QuestionOptionRow,
  questionOptions,
  type QuestionRow,
  questions,
} from './exam.schema.js';

/** A question placed in an exam, with its options in order. */
export interface PlacedQuestion {
  placement: ExamQuestionRow;
  question: QuestionRow;
  options: QuestionOptionRow[];
}

type ExamSettings = Partial<
  Pick<
    ExamRow,
    | 'durationMinutes'
    | 'opensAt'
    | 'closesAt'
    | 'maxAttempts'
    | 'shuffleQuestions'
    | 'shuffleOptions'
    | 'reveal'
    | 'passPercent'
    | 'afterMediaId'
    | 'version'
  >
>;

type QuestionFields = Pick<QuestionRow, 'kind' | 'body' | 'explanation' | 'answer'>;
/** Only a copy has these from the start: its own picture, and the bank question it came from. */
type CopyFields = Partial<Pick<QuestionRow, 'imageRef' | 'bankQuestionId'>>;

/**
 * Data access for exams and their questions. All tables are row-level secured: every method
 * expects the transaction to be scoped to the acting workspace.
 */
@Injectable()
export class ExamRepository {
  async insertExam(tx: Tx, data: { lessonId: string; workspaceId: string }): Promise<void> {
    await tx.insert(exams).values(data);
  }

  async findExam(tx: Tx, lessonId: string): Promise<ExamRow | undefined> {
    const [row] = await tx.select().from(exams).where(eq(exams.lessonId, lessonId));
    return row;
  }

  async findExams(tx: Tx, lessonIds: string[]): Promise<ExamRow[]> {
    if (!lessonIds.length) return [];
    return tx.select().from(exams).where(inArray(exams.lessonId, lessonIds));
  }

  /** A student's submitted attempts of these exams, with each exam's pass mark (M3.4). */
  async submittedBy(tx: Tx, userId: string, lessonIds: string[]) {
    if (!lessonIds.length) return [];
    return tx
      .select({
        examId: examAttempts.examId,
        score: examAttempts.score,
        maxScore: examAttempts.maxScore,
        pendingEssays: examAttempts.pendingEssays,
        passPercent: exams.passPercent,
      })
      .from(examAttempts)
      .innerJoin(exams, eq(exams.lessonId, examAttempts.examId))
      .where(
        and(
          eq(examAttempts.studentUserId, userId),
          inArray(examAttempts.examId, lessonIds),
          isNotNull(examAttempts.submittedAt),
        ),
      );
  }

  async updateExam(tx: Tx, lessonId: string, data: ExamSettings): Promise<ExamRow> {
    const [row] = await tx.update(exams).set(data).where(eq(exams.lessonId, lessonId)).returning();
    return row;
  }

  /** Question count and points per exam. */
  async totals(
    tx: Tx,
    examIds: string[],
  ): Promise<Map<string, { questionCount: number; totalPoints: number }>> {
    const result = new Map<string, { questionCount: number; totalPoints: number }>();
    if (!examIds.length) return result;
    const rows = await tx
      .select({
        examId: examQuestions.examId,
        n: sql<number>`count(*)::int`,
        points: sql<number>`coalesce(sum(${examQuestions.points}), 0)::int`,
      })
      .from(examQuestions)
      .where(inArray(examQuestions.examId, examIds))
      .groupBy(examQuestions.examId);
    for (const r of rows) result.set(r.examId, { questionCount: r.n, totalPoints: r.points });
    return result;
  }

  /** The exam's questions in order, each with its options in order. */
  async placed(tx: Tx, examId: string): Promise<PlacedQuestion[]> {
    const rows = await tx
      .select({ placement: examQuestions, question: questions })
      .from(examQuestions)
      .innerJoin(questions, eq(questions.id, examQuestions.questionId))
      .where(eq(examQuestions.examId, examId))
      .orderBy(asc(examQuestions.position), asc(examQuestions.id));
    const options = await this.optionsOf(
      tx,
      rows.map((r) => r.question.id),
    );
    return rows.map((r) => ({ ...r, options: options.get(r.question.id) ?? [] }));
  }

  /** The options of these questions, in order. */
  async optionsOf(tx: Tx, questionIds: string[]): Promise<Map<string, QuestionOptionRow[]>> {
    const result = new Map<string, QuestionOptionRow[]>();
    if (!questionIds.length) return result;
    const rows = await tx
      .select()
      .from(questionOptions)
      .where(inArray(questionOptions.questionId, questionIds))
      .orderBy(asc(questionOptions.position), asc(questionOptions.id));
    for (const o of rows) result.set(o.questionId, [...(result.get(o.questionId) ?? []), o]);
    return result;
  }

  async placement(
    tx: Tx,
    examId: string,
    questionId: string,
  ): Promise<{ placement: ExamQuestionRow; question: QuestionRow } | undefined> {
    const [row] = await tx
      .select({ placement: examQuestions, question: questions })
      .from(examQuestions)
      .innerJoin(questions, eq(questions.id, examQuestions.questionId))
      .where(and(eq(examQuestions.examId, examId), eq(examQuestions.questionId, questionId)));
    return row;
  }

  async lastPosition(tx: Tx, examId: string): Promise<number | null> {
    const [row] = await tx
      .select({ position: max(examQuestions.position) })
      .from(examQuestions)
      .where(eq(examQuestions.examId, examId));
    return row?.position ?? null;
  }

  async insertQuestion(
    tx: Tx,
    data: QuestionFields & CopyFields & { workspaceId: string; createdByUserId: string },
  ): Promise<QuestionRow> {
    const [row] = await tx.insert(questions).values(data).returning();
    return row;
  }

  async updateQuestion(
    tx: Tx,
    id: string,
    data: Partial<QuestionFields> & CopyFields,
  ): Promise<QuestionRow> {
    const [row] = await tx.update(questions).set(data).where(eq(questions.id, id)).returning();
    return row;
  }

  /** Replaces a question's options with these, in this order. */
  async setOptions(
    tx: Tx,
    question: { id: string; workspaceId: string },
    options: { body: string; isCorrect: boolean }[],
  ): Promise<void> {
    await tx.delete(questionOptions).where(eq(questionOptions.questionId, question.id));
    if (!options.length) return;
    await tx.insert(questionOptions).values(
      options.map((o, position) => ({
        workspaceId: question.workspaceId,
        questionId: question.id,
        body: o.body,
        isCorrect: o.isCorrect,
        position,
      })),
    );
  }

  async place(
    tx: Tx,
    data: Pick<ExamQuestionRow, 'workspaceId' | 'examId' | 'questionId' | 'points' | 'position'>,
  ): Promise<void> {
    await tx.insert(examQuestions).values(data);
  }

  async setPoints(tx: Tx, placementId: string, points: number): Promise<void> {
    await tx.update(examQuestions).set({ points }).where(eq(examQuestions.id, placementId));
  }

  /** Positions follow the order of `questionIds`, in one statement. */
  async order(tx: Tx, examId: string, questionIds: string[]): Promise<void> {
    if (!questionIds.length) return;
    await tx.execute(sql`
      update ${examQuestions} set position = v.position
      from unnest(${`{${questionIds.join(',')}}`}::uuid[]) with ordinality as v(id, position)
      where ${examQuestions.examId} = ${examId} and ${examQuestions.questionId} = v.id`);
  }

  /** Deletes questions (their options and placements go with them); returns their picture keys. */
  async deleteQuestions(tx: Tx, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await tx
      .delete(questions)
      .where(inArray(questions.id, ids))
      .returning({ imageRef: questions.imageRef });
    return rows.map((r) => r.imageRef).filter((r): r is string => !!r);
  }

  /** Ids of the questions placed in these exams. */
  async questionIdsOf(tx: Tx, examIds: string[]): Promise<string[]> {
    if (!examIds.length) return [];
    const rows = await tx
      .select({ id: examQuestions.questionId })
      .from(examQuestions)
      .where(inArray(examQuestions.examId, examIds));
    return rows.map((r) => r.id);
  }
}
