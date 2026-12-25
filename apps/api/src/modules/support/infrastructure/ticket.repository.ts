import { Injectable } from '@nestjs/common';
import type { HelpStatus } from '@edu/shared';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type NewTicketMessageRow,
  type NewTicketRow,
  ticketMessages,
  type TicketMessageRow,
  type TicketRow,
  tickets,
} from './support.schema.js';

/** Help requests and their messages (M4.3). Every method runs in the caller's transaction. */
@Injectable()
export class TicketRepository {
  async insert(tx: Tx, data: NewTicketRow): Promise<TicketRow> {
    const [row] = await tx.insert(tickets).values(data).returning();
    return row;
  }

  async find(tx: Tx, id: string): Promise<TicketRow | undefined> {
    const [row] = await tx.select().from(tickets).where(eq(tickets.id, id));
    return row;
  }

  /** Locks the request, so two messages or a message and a close do not cross. */
  async lock(tx: Tx, id: string): Promise<TicketRow | undefined> {
    const [row] = await tx.select().from(tickets).where(eq(tickets.id, id)).for('update');
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        TicketRow,
        | 'status'
        | 'messageCount'
        | 'lastAt'
        | 'answeredAt'
        | 'closedAt'
        | 'closedByUserId'
        | 'closedByTimer'
        | 'picturesRemovedAt'
        | 'version'
      >
    >,
  ): Promise<TicketRow> {
    const [row] = await tx.update(tickets).set(data).where(eq(tickets.id, id)).returning();
    return row;
  }

  /** Serialises one student's requests to one teacher, so the open limit holds. */
  async lockStudent(tx: Tx, workspaceId: string, studentUserId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`help:${workspaceId}:${studentUserId}`}, 0))`,
    );
  }

  async openOf(tx: Tx, workspaceId: string, studentUserId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(tickets)
      .where(
        and(
          eq(tickets.workspaceId, workspaceId),
          eq(tickets.studentUserId, studentUserId),
          ne(tickets.status, 'CLOSED'),
        ),
      );
    return row?.n ?? 0;
  }

  /** The student's requests across teachers, newest activity first. */
  async ofStudent(tx: Tx, studentUserId: string, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(eq(tickets.studentUserId, studentUserId))
      .orderBy(desc(tickets.lastAt))
      .limit(limit);
  }

  /** The team's queue: the oldest waiting first, closed ones newest first. */
  async queue(
    tx: Tx,
    filter: { workspaceId: string; status: HelpStatus; courseId?: string },
    page: { limit: number; offset: number },
  ): Promise<{ rows: TicketRow[]; total: number }> {
    // The workspace is named, not left to RLS: a member may also hold requests as a student.
    const where = and(
      eq(tickets.workspaceId, filter.workspaceId),
      eq(tickets.status, filter.status),
      filter.courseId ? eq(tickets.courseId, filter.courseId) : undefined,
    );
    const rows = await tx
      .select()
      .from(tickets)
      .where(where)
      .orderBy(filter.status === 'CLOSED' ? desc(tickets.lastAt) : asc(tickets.lastAt))
      .limit(page.limit)
      .offset(page.offset);
    const [total] = await tx.select({ n: count() }).from(tickets).where(where);
    return { rows, total: total?.n ?? 0 };
  }

  /** Requests waiting for the team of this workspace. */
  async waiting(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(tickets)
      .where(and(eq(tickets.workspaceId, workspaceId), eq(tickets.status, 'NEW')));
    return row?.n ?? 0;
  }

  /** Courses this workspace's requests are about, for the queue's filter. */
  async courses(tx: Tx, workspaceId: string): Promise<{ id: string; title: string }[]> {
    const rows = await tx
      .selectDistinctOn([tickets.courseId], {
        id: tickets.courseId,
        title: sql<string>`${tickets.about}->>'courseTitle'`,
      })
      .from(tickets)
      .where(eq(tickets.workspaceId, workspaceId))
      .orderBy(tickets.courseId, desc(tickets.lastAt));
    return rows.sort((a, b) => a.title.localeCompare(b.title));
  }

  async addMessage(tx: Tx, data: NewTicketMessageRow): Promise<TicketMessageRow> {
    const [row] = await tx.insert(ticketMessages).values(data).returning();
    return row;
  }

  /** Oldest first; `skip` leaves out the first ones (messages are never removed). */
  async messages(tx: Tx, ticketId: string, skip = 0): Promise<TicketMessageRow[]> {
    return tx
      .select()
      .from(ticketMessages)
      .where(eq(ticketMessages.ticketId, ticketId))
      .orderBy(asc(ticketMessages.createdAt), asc(ticketMessages.id))
      .offset(skip);
  }

  /** The first message of each request, for list previews. */
  async firstMessages(tx: Tx, ticketIds: string[]): Promise<Map<string, TicketMessageRow>> {
    if (!ticketIds.length) return new Map();
    const rows = await tx
      .selectDistinctOn([ticketMessages.ticketId])
      .from(ticketMessages)
      .where(inArray(ticketMessages.ticketId, ticketIds))
      .orderBy(ticketMessages.ticketId, asc(ticketMessages.createdAt), asc(ticketMessages.id));
    return new Map(rows.map((r) => [r.ticketId, r]));
  }

  async message(tx: Tx, id: string): Promise<TicketMessageRow | undefined> {
    const [row] = await tx.select().from(ticketMessages).where(eq(ticketMessages.id, id));
    return row;
  }

  // ---- The worker ----

  /** Answered requests the student left without a reply since `before`, across workspaces. */
  async answeredBefore(tx: Tx, before: Date, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(and(eq(tickets.status, 'ANSWERED'), lt(tickets.answeredAt, before)))
      .orderBy(asc(tickets.answeredAt))
      .limit(limit);
  }

  /** Closed requests whose pictures are due to go, across workspaces. */
  async closedBefore(tx: Tx, before: Date, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.status, 'CLOSED'),
          lt(tickets.closedAt, before),
          isNull(tickets.picturesRemovedAt),
        ),
      )
      .orderBy(asc(tickets.closedAt))
      .limit(limit);
  }

  /** Forgets the pictures of these requests; returns their storage keys to delete. */
  async dropPictures(tx: Tx, ticketIds: string[]): Promise<string[]> {
    if (!ticketIds.length) return [];
    const where = and(
      inArray(ticketMessages.ticketId, ticketIds),
      isNotNull(ticketMessages.pictureRef),
    );
    const rows = await tx
      .select({ ref: ticketMessages.pictureRef })
      .from(ticketMessages)
      .where(where)
      .for('update');
    await tx.update(ticketMessages).set({ pictureRef: null, pictureBytes: null }).where(where);
    return rows.map((r) => r.ref!);
  }
}
