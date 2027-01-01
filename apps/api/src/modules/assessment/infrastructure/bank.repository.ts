import { Injectable } from '@nestjs/common';
import type { bankQuerySchema } from '@edu/shared';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { Tx } from '../../../database/database.service.js';
import { bankQuestions, examQuestions, type QuestionRow, questions } from './exam.schema.js';

export type BankRow = typeof bankQuestions.$inferSelect;
type BankFields = Pick<BankRow, 'gradeLevelId' | 'subjectId' | 'topic' | 'difficulty' | 'points'>;

export interface BankEntry {
  bank: BankRow;
  question: QuestionRow;
}

type BankFilter = Omit<z.output<typeof bankQuerySchema>, 'page'> & { authorId?: string };

/**
 * Data access for the question bank (M9.1). Row-level secured: every method expects the
 * transaction to be scoped to the acting workspace. `authorId` keeps to one person's questions.
 */
@Injectable()
export class BankRepository {
  async insert(
    tx: Tx,
    data: BankFields & { questionId: string; workspaceId: string; fromAi?: boolean },
  ): Promise<void> {
    await tx.insert(bankQuestions).values(data);
  }

  async update(tx: Tx, questionId: string, data: BankFields): Promise<void> {
    await tx.update(bankQuestions).set(data).where(eq(bankQuestions.questionId, questionId));
  }

  async find(
    tx: Tx,
    id: string,
    options: { authorId?: string; lock?: boolean } = {},
  ): Promise<BankEntry | undefined> {
    const query = this.base(tx).where(
      and(
        eq(bankQuestions.questionId, id),
        options.authorId ? eq(questions.createdByUserId, options.authorId) : undefined,
      ),
    );
    const [row] = await (options.lock ? query.for('update') : query);
    return row;
  }

  async findMany(tx: Tx, ids: string[], authorId?: string): Promise<BankEntry[]> {
    if (!ids.length) return [];
    return this.base(tx).where(
      and(
        inArray(bankQuestions.questionId, ids),
        authorId ? eq(questions.createdByUserId, authorId) : undefined,
      ),
    );
  }

  /** Newest first. */
  async list(tx: Tx, filter: BankFilter, limit: number, offset: number): Promise<BankEntry[]> {
    return this.base(tx)
      .where(where(filter))
      .orderBy(desc(bankQuestions.questionId))
      .limit(limit)
      .offset(offset);
  }

  async total(tx: Tx, filter: BankFilter): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(bankQuestions)
      .innerJoin(questions, eq(questions.id, bankQuestions.questionId))
      .where(where(filter));
    return row.n;
  }

  /** The topics in use, by name. */
  async topics(
    tx: Tx,
    filter: Pick<BankFilter, 'gradeLevelId' | 'subjectId' | 'authorId'>,
  ): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ topic: bankQuestions.topic })
      .from(bankQuestions)
      .innerJoin(questions, eq(questions.id, bankQuestions.questionId))
      .where(and(where(filter), isNotNull(bankQuestions.topic)))
      .orderBy(asc(bankQuestions.topic));
    return rows.map((r) => r.topic).filter((t): t is string => !!t);
  }

  /** The words of the newest questions on a topic, so that drafts do not repeat them. */
  async wordings(
    tx: Tx,
    filter: Pick<BankFilter, 'gradeLevelId' | 'subjectId' | 'topic' | 'authorId'>,
    limit: number,
  ): Promise<string[]> {
    const rows = await tx
      .select({ body: questions.body })
      .from(bankQuestions)
      .innerJoin(questions, eq(questions.id, bankQuestions.questionId))
      .where(where(filter))
      .orderBy(desc(bankQuestions.questionId))
      .limit(limit);
    return rows.map((r) => r.body);
  }

  /** How many exams and assignments hold a copy of each question. */
  async uses(tx: Tx, ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await tx
      .select({ id: questions.bankQuestionId, n: count() })
      .from(questions)
      .innerJoin(examQuestions, eq(examQuestions.questionId, questions.id))
      .where(inArray(questions.bankQuestionId, ids))
      .groupBy(questions.bankQuestionId);
    return new Map(rows.map((r) => [r.id!, r.n]));
  }

  private base(tx: Tx) {
    return tx
      .select({ bank: bankQuestions, question: questions })
      .from(bankQuestions)
      .innerJoin(questions, eq(questions.id, bankQuestions.questionId));
  }
}

function where(filter: BankFilter): SQL | undefined {
  return and(
    filter.authorId ? eq(questions.createdByUserId, filter.authorId) : undefined,
    filter.kind ? eq(questions.kind, filter.kind) : undefined,
    filter.gradeLevelId ? eq(bankQuestions.gradeLevelId, filter.gradeLevelId) : undefined,
    filter.subjectId ? eq(bankQuestions.subjectId, filter.subjectId) : undefined,
    filter.topic ? eq(bankQuestions.topic, filter.topic) : undefined,
    filter.difficulty ? eq(bankQuestions.difficulty, filter.difficulty) : undefined,
    filter.q
      ? ilike(questions.body, `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
      : undefined,
  );
}
