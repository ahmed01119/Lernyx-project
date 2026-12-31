import { Injectable } from '@nestjs/common';
import {
  ASSISTANT_LIMITS,
  type AssistantConcern,
  type AssistantReport,
  type AssistantTab,
  cairoToday,
} from '@edu/shared';
import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type AssistantConversationRow,
  assistantConversations,
  type AssistantQuestionRow,
  assistantQuestions,
} from './assistant.schema.js';

const DAY_MS = 86_400_000;

/** Conversations with the student's assistant (M10.4b). Runs in the caller's transaction. */
@Injectable()
export class ConversationRepository {
  // ---- The student ----

  /** Their latest one about a lesson. */
  async latest(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    lessonId: string,
  ): Promise<AssistantConversationRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantConversations)
      .where(
        and(
          eq(assistantConversations.workspaceId, workspaceId),
          eq(assistantConversations.studentUserId, studentUserId),
          eq(assistantConversations.lessonId, lessonId),
        ),
      )
      .orderBy(desc(assistantConversations.id))
      .limit(1);
    return row;
  }

  async start(
    tx: Tx,
    row: Pick<
      AssistantConversationRow,
      'workspaceId' | 'studentUserId' | 'courseId' | 'lessonId' | 'courseTitle' | 'lessonTitle'
    >,
  ): Promise<AssistantConversationRow> {
    const [made] = await tx.insert(assistantConversations).values(row).returning();
    return made;
  }

  async lock(tx: Tx, id: string): Promise<AssistantConversationRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantConversations)
      .where(eq(assistantConversations.id, id))
      .for('update');
    return row;
  }

  /** Adds a question; a concern closes the conversation. */
  async add(
    tx: Tx,
    row: Pick<
      AssistantQuestionRow,
      | 'workspaceId'
      | 'conversationId'
      | 'studentUserId'
      | 'body'
      | 'outcome'
      | 'answer'
      | 'added'
      | 'examLike'
    >,
    danger: { concern: AssistantConcern; held: boolean } | null,
  ): Promise<void> {
    await tx.insert(assistantQuestions).values(row);
    await tx
      .update(assistantConversations)
      .set({
        questionCount: sql`${assistantConversations.questionCount} + 1`,
        lastAt: sql`now()`,
        ...(danger ? { ...danger, closedAt: sql`now()` } : {}),
      })
      .where(eq(assistantConversations.id, row.conversationId));
  }

  /** Asked today (Cairo) with every teacher. Run in the student's scope. */
  async askedToday(tx: Tx, studentUserId: string, now = new Date()): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(assistantQuestions)
      .where(
        and(
          eq(assistantQuestions.studentUserId, studentUserId),
          gt(assistantQuestions.createdAt, new Date(now.getTime() - 2 * DAY_MS)),
          sql`(${assistantQuestions.createdAt} at time zone 'Africa/Cairo')::date = ${cairoToday(now)}::date`,
        ),
      );
    return row?.n ?? 0;
  }

  async question(tx: Tx, id: string): Promise<AssistantQuestionRow | undefined> {
    const [row] = await tx.select().from(assistantQuestions).where(eq(assistantQuestions.id, id));
    return row;
  }

  async report(tx: Tx, id: string, reported: AssistantReport): Promise<void> {
    await tx.update(assistantQuestions).set({ reported }).where(eq(assistantQuestions.id, id));
  }

  async passed(tx: Tx, id: string, ticketId: string): Promise<void> {
    await tx.update(assistantQuestions).set({ ticketId }).where(eq(assistantQuestions.id, id));
  }

  /** Oldest first. */
  async questions(tx: Tx, conversationId: string): Promise<AssistantQuestionRow[]> {
    return tx
      .select()
      .from(assistantQuestions)
      .where(eq(assistantQuestions.conversationId, conversationId))
      .orderBy(asc(assistantQuestions.id));
  }

  // ---- The team ----

  async find(tx: Tx, id: string): Promise<AssistantConversationRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantConversations)
      .where(eq(assistantConversations.id, id));
    return row;
  }

  async list(
    tx: Tx,
    filter: { workspaceId: string; tab: AssistantTab },
    page: { limit: number; offset: number },
  ): Promise<{ rows: AssistantConversationRow[]; total: number }> {
    const where = and(
      eq(assistantConversations.workspaceId, filter.workspaceId),
      eq(assistantConversations.held, false),
      filter.tab === 'CONCERN' ? isNotNull(assistantConversations.concern) : undefined,
      filter.tab === 'REPORTED'
        ? exists(
            tx
              .select({ one: sql`1` })
              .from(assistantQuestions)
              .where(
                and(
                  eq(assistantQuestions.workspaceId, filter.workspaceId),
                  eq(assistantQuestions.conversationId, assistantConversations.id),
                  isNotNull(assistantQuestions.reported),
                ),
              ),
          )
        : undefined,
    );
    const rows = await tx
      .select()
      .from(assistantConversations)
      .where(where)
      .orderBy(desc(assistantConversations.lastAt), desc(assistantConversations.id))
      .limit(page.limit)
      .offset(page.offset);
    const [all] = await tx.select({ n: count() }).from(assistantConversations).where(where);
    return { rows, total: all?.n ?? 0 };
  }

  /** The first question of each, and how many of its answers were reported. */
  async starts(tx: Tx, ids: string[]): Promise<Map<string, { body: string; reported: number }>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .selectDistinctOn([assistantQuestions.conversationId], {
        id: assistantQuestions.conversationId,
        body: assistantQuestions.body,
        reported: sql<number>`(count(${assistantQuestions.reported})
          over (partition by ${assistantQuestions.conversationId}))::int`,
      })
      .from(assistantQuestions)
      .where(inArray(assistantQuestions.conversationId, ids))
      .orderBy(assistantQuestions.conversationId, assistantQuestions.id);
    return new Map(rows.map((r) => [r.id, r]));
  }

  // ---- The worker ----

  /**
   * Across workspaces, in the platform scope: those past their days, and those from before a
   * parent turned the assistant off. One closed for safety is kept for its year in any case.
   */
  async removeOld(tx: Tx, now: Date): Promise<number> {
    const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
    const result = await tx.execute(sql`
      delete from assistant_conversations c
      where case when c.concern is not null
        then c.closed_at < ${before(ASSISTANT_LIMITS.keptDaysConcern)}::timestamptz
        else c.created_at < ${before(ASSISTANT_LIMITS.keptDays)}::timestamptz
          or not exists (
            select 1 from assistant_consents a
            where a.student_user_id = c.student_user_id and a.ended_at is null
              and a.created_at <= c.created_at
          )
        end`);
    return result.rowCount ?? 0;
  }
}
