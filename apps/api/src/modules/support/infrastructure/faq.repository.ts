import { Injectable } from '@nestjs/common';
import { FAQ_LIMITS, type FaqGap, type FaqPlace, type FaqStatus } from '@edu/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { courses, lessons } from '../../content/infrastructure/content.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import {
  aiSettings,
  aiUsage,
  type AiUsageRow,
  faqRequests,
  type FaqRow,
  faqs,
  ticketMessages,
  type TicketMessageRow,
  type TicketRow,
  tickets,
} from './support.schema.js';

/** Requests are read by AI again once, with later ones, when nothing was like them. */
const READS = 2;

export interface FaqView {
  faq: FaqRow;
  course: string;
  item: { title: string; kind: FaqPlace['kind'] } | null;
  requests: number;
}

/** Common questions (M10.1) and the AI runs behind them. Runs in the caller's transaction. */
@Injectable()
export class FaqRepository {
  async list(
    tx: Tx,
    filter: { workspaceId: string; status: FaqStatus; courseId?: string },
    page: { limit: number; offset: number },
  ): Promise<{ rows: FaqView[]; total: number }> {
    const where = and(
      eq(faqs.workspaceId, filter.workspaceId),
      eq(faqs.status, filter.status),
      filter.courseId ? eq(faqs.courseId, filter.courseId) : undefined,
      isNull(courses.deletedAt),
    );
    const rows = await this.views(tx, where).limit(page.limit).offset(page.offset);
    const [total] = await tx
      .select({ n: count() })
      .from(faqs)
      .innerJoin(courses, eq(courses.id, faqs.courseId))
      .where(where);
    return { rows: rows.map(view), total: total?.n ?? 0 };
  }

  async view(tx: Tx, workspaceId: string, id: string): Promise<FaqView | undefined> {
    const [row] = await this.views(tx, and(eq(faqs.workspaceId, workspaceId), eq(faqs.id, id)));
    return row && view(row);
  }

  private views(tx: Tx, where: ReturnType<typeof and>) {
    return tx
      .select({
        faq: faqs,
        course: courses.title,
        itemTitle: lessons.title,
        itemKind: lessons.kind,
        requests: sql<number>`(select count(*)::int from ${faqRequests} r where r.faq_id = ${faqs.id})`,
      })
      .from(faqs)
      .innerJoin(courses, eq(courses.id, faqs.courseId))
      .leftJoin(lessons, eq(lessons.id, faqs.lessonId))
      .where(where)
      .orderBy(desc(faqs.id));
  }

  async counts(tx: Tx, workspaceId: string): Promise<Map<FaqStatus, number>> {
    const rows = await tx
      .select({ status: faqs.status, n: count() })
      .from(faqs)
      .innerJoin(courses, eq(courses.id, faqs.courseId))
      .where(and(eq(faqs.workspaceId, workspaceId), isNull(courses.deletedAt)))
      .groupBy(faqs.status);
    return new Map(rows.map((r) => [r.status, r.n]));
  }

  /** Serialises additions in one workspace, so the limit holds. */
  async lockWorkspace(tx: Tx, workspaceId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`faqs:${workspaceId}`}, 0))`,
    );
  }

  /** Drafts and published ones; what was refused does not take a place. */
  async kept(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(faqs)
      .where(and(eq(faqs.workspaceId, workspaceId), ne(faqs.status, 'DISMISSED')));
    return row?.n ?? 0;
  }

  async insert(
    tx: Tx,
    data: {
      workspaceId: string;
      courseId: string;
      lessonId: string | null;
      status: FaqStatus;
      question: string;
      answer: string;
      byAi?: boolean;
      gap?: FaqGap | null;
      updatedByUserId?: string;
    },
    ticketIds: string[] = [],
  ): Promise<string> {
    const [row] = await tx.insert(faqs).values(data).returning({ id: faqs.id });
    if (ticketIds.length > 0) {
      await tx
        .insert(faqRequests)
        .values(
          ticketIds.map((ticketId) => ({ faqId: row.id, ticketId, workspaceId: data.workspaceId })),
        );
    }
    return row.id;
  }

  async lock(tx: Tx, workspaceId: string, id: string): Promise<FaqRow | undefined> {
    const [row] = await tx
      .select()
      .from(faqs)
      .where(and(eq(faqs.workspaceId, workspaceId), eq(faqs.id, id), ne(faqs.status, 'DISMISSED')))
      .for('update');
    return row;
  }

  async update(
    tx: Tx,
    row: FaqRow,
    data: Partial<
      Pick<FaqRow, 'lessonId' | 'status' | 'question' | 'answer' | 'gap' | 'updatedByUserId'>
    >,
  ): Promise<void> {
    await tx
      .update(faqs)
      .set({ ...data, version: row.version + 1 })
      .where(eq(faqs.id, row.id));
  }

  async remove(tx: Tx, id: string): Promise<void> {
    await tx.delete(faqs).where(eq(faqs.id, id));
  }

  /** The help requests behind a question, newest first. */
  async requests(tx: Tx, workspaceId: string, faqId: string, limit: number): Promise<TicketRow[]> {
    const rows = await tx
      .select({ ticket: tickets })
      .from(faqRequests)
      .innerJoin(tickets, eq(tickets.id, faqRequests.ticketId))
      .where(and(eq(faqRequests.faqId, faqId), eq(faqRequests.workspaceId, workspaceId)))
      .orderBy(desc(tickets.lastAt))
      .limit(limit);
    return rows.map((r) => r.ticket);
  }

  /** Published ones of a course for its students: the whole course's first, then by item. */
  async published(
    tx: Tx,
    workspaceId: string,
    courseId: string,
    lessonIds: string[],
  ): Promise<FaqRow[]> {
    return tx
      .select()
      .from(faqs)
      .where(
        and(
          eq(faqs.workspaceId, workspaceId),
          eq(faqs.courseId, courseId),
          eq(faqs.status, 'PUBLISHED'),
          or(
            isNull(faqs.lessonId),
            lessonIds.length > 0 ? inArray(faqs.lessonId, lessonIds) : undefined,
          ),
        ),
      )
      .orderBy(asc(faqs.id));
  }

  /** Which of these courses and items are still there, and what the items are. */
  async places(
    tx: Tx,
    courseIds: string[],
    itemIds: string[],
  ): Promise<{ courses: Set<string>; items: Map<string, FaqPlace['kind']> }> {
    const found =
      courseIds.length > 0
        ? await tx
            .select({ id: courses.id })
            .from(courses)
            .where(and(inArray(courses.id, courseIds), isNull(courses.deletedAt)))
        : [];
    const items =
      itemIds.length > 0
        ? await tx
            .select({ id: lessons.id, kind: lessons.kind })
            .from(lessons)
            .where(inArray(lessons.id, itemIds))
        : [];
    return {
      courses: new Set(found.map((c) => c.id)),
      items: new Map(items.flatMap((i) => (i.kind === 'LIVE' ? [] : [[i.id, i.kind]]))),
    };
  }

  async ticketsByIds(tx: Tx, ids: string[]): Promise<TicketRow[]> {
    return ids.length > 0 ? tx.select().from(tickets).where(inArray(tickets.id, ids)) : [];
  }

  // ---- AI ----

  async aiOn(tx: Tx, workspaceId: string): Promise<boolean> {
    const [row] = await tx
      .select({ on: aiSettings.faqDrafts })
      .from(aiSettings)
      .where(eq(aiSettings.workspaceId, workspaceId));
    return row?.on ?? false;
  }

  async setAi(tx: Tx, workspaceId: string, on: boolean, userId: string): Promise<void> {
    await tx
      .insert(aiSettings)
      .values({ workspaceId, faqDrafts: on, changedByUserId: userId })
      .onConflictDoUpdate({
        target: aiSettings.workspaceId,
        set: { faqDrafts: on, changedByUserId: userId },
      });
  }

  async lastRun(tx: Tx, workspaceId: string): Promise<AiUsageRow | undefined> {
    const [row] = await tx
      .select()
      .from(aiUsage)
      .where(and(eq(aiUsage.workspaceId, workspaceId), eq(aiUsage.feature, 'FAQ')))
      .orderBy(desc(aiUsage.createdAt))
      .limit(1);
    return row;
  }

  /** Answered requests AI has not read. */
  async unread(tx: Tx, workspaceId: string, since: Date): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(tickets)
      .where(and(this.readable(workspaceId, since), eq(tickets.faqReads, 0)));
    return row?.n ?? 0;
  }

  /** What the next run reads: new ones first, then those nothing was like the first time. */
  async toRead(tx: Tx, workspaceId: string, since: Date, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(this.readable(workspaceId, since))
      .orderBy(asc(tickets.faqReads), desc(tickets.answeredAt))
      .limit(limit);
  }

  private readable(workspaceId: string, since: Date) {
    return and(
      eq(tickets.workspaceId, workspaceId),
      eq(tickets.type, 'HELP'),
      // One waiting for the team again is not settled.
      ne(tickets.status, 'NEW'),
      isNotNull(tickets.answeredAt),
      gt(tickets.answeredAt, since),
      lt(tickets.faqReads, READS),
      sql`not exists (select 1 from ${faqRequests} r where r.ticket_id = ${tickets.id})`,
    );
  }

  /** What was said in these requests, oldest first, without the team's own notes. */
  async talk(tx: Tx, ticketIds: string[]): Promise<TicketMessageRow[]> {
    if (ticketIds.length === 0) return [];
    return tx
      .select()
      .from(ticketMessages)
      .where(and(inArray(ticketMessages.ticketId, ticketIds), eq(ticketMessages.internal, false)))
      .orderBy(asc(ticketMessages.createdAt), asc(ticketMessages.id));
  }

  /** Every question of these courses, refused ones too, newest first. */
  async known(
    tx: Tx,
    courseIds: string[],
    limit: number,
  ): Promise<{ courseId: string; question: string }[]> {
    if (courseIds.length === 0) return [];
    return tx
      .select({ courseId: faqs.courseId, question: faqs.question })
      .from(faqs)
      .where(inArray(faqs.courseId, courseIds))
      .orderBy(desc(faqs.id))
      .limit(limit);
  }

  async markRead(tx: Tx, ticketIds: string[]): Promise<void> {
    await tx
      .update(tickets)
      .set({ faqReads: sql`${tickets.faqReads} + 1` })
      .where(inArray(tickets.id, ticketIds));
  }

  // Across workspaces, in the platform scope.

  /** Active workspaces with AI on, whose last run was long enough ago. */
  async due(tx: Tx, before: { done: Date; failed: Date }): Promise<string[]> {
    const rows = await tx
      .select({ id: aiSettings.workspaceId })
      .from(aiSettings)
      .innerJoin(workspaces, eq(workspaces.id, aiSettings.workspaceId))
      .where(
        and(
          eq(aiSettings.faqDrafts, true),
          eq(workspaces.status, 'ACTIVE'),
          sql`not exists (
            select 1 from ${aiUsage} u
            where u.workspace_id = ${aiSettings.workspaceId} and u.feature = 'FAQ'
              and (u.state in ('SENDING', 'SENT')
                or (u.state = 'DONE' and u.created_at > ${before.done.toISOString()}::timestamptz)
                or (u.state = 'FAILED' and u.created_at > ${before.failed.toISOString()}::timestamptz)))`,
        ),
      )
      .orderBy(asc(aiSettings.workspaceId));
    return rows.map((r) => r.id);
  }

  async openRuns(tx: Tx): Promise<AiUsageRow[]> {
    return tx
      .select()
      .from(aiUsage)
      .where(inArray(aiUsage.state, ['SENDING', 'SENT']))
      .orderBy(asc(aiUsage.createdAt));
  }

  /** What AI cost since then in every workspace, with the most that is still under way. */
  async spent(tx: Tx, since: Date): Promise<number> {
    const [row] = await tx
      .select({ sum: sql<string | null>`sum(${aiUsage.costMicros})` })
      .from(aiUsage)
      .where(gt(aiUsage.createdAt, since));
    return Number(row?.sum ?? 0);
  }

  async startRun(
    tx: Tx,
    data: { workspaceId: string; model: string; ticketIds: string[]; costMicros: number },
  ): Promise<string> {
    const [row] = await tx
      .insert(aiUsage)
      .values({ ...data, feature: 'FAQ' })
      .returning({ id: aiUsage.id });
    return row.id;
  }

  async lockRun(tx: Tx, id: string): Promise<AiUsageRow | undefined> {
    const [row] = await tx.select().from(aiUsage).where(eq(aiUsage.id, id)).for('update');
    return row;
  }

  async updateRun(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        AiUsageRow,
        | 'state'
        | 'providerRef'
        | 'results'
        | 'inputTokens'
        | 'outputTokens'
        | 'costMicros'
        | 'error'
        | 'finishedAt'
      >
    >,
  ): Promise<void> {
    await tx.update(aiUsage).set(data).where(eq(aiUsage.id, id));
  }
}

function view(row: {
  faq: FaqRow;
  course: string;
  itemTitle: string | null;
  itemKind: 'LESSON' | 'EXAM' | 'ASSIGNMENT' | 'LIVE' | null;
  requests: number;
}): FaqView {
  return {
    faq: row.faq,
    course: row.course,
    // Live classes hold no questions, so none is ever put on one.
    item:
      row.itemTitle !== null && row.itemKind && row.itemKind !== 'LIVE'
        ? { title: row.itemTitle, kind: row.itemKind }
        : null,
    requests: row.requests,
  };
}

/** How far back requests are read. */
const FAQ_READ_DAYS = 90;
export const readSince = (now: Date) => new Date(now.getTime() - FAQ_READ_DAYS * 86_400_000);
export const enoughToRead = (unread: number) => unread >= FAQ_LIMITS.requestsToDraft;
