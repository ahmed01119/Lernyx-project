import { Injectable } from '@nestjs/common';
import type { HelpQueueTab, HelpStatus } from '@edu/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type NewTicketEventRow,
  type NewTicketMessageRow,
  type NewTicketRow,
  ticketEvents,
  type TicketEventRow,
  ticketMessages,
  type TicketMessageRow,
  type TicketRow,
  tickets,
} from './support.schema.js';

type TicketType = TicketRow['type'];
const isHelp = eq(tickets.type, 'HELP');

/**
 * Help requests (M4.3), complaints (M6.4) and their messages. Every method runs in the caller's
 * transaction. Lists and counts are of help requests unless a type is given.
 */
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
        | 'assigneeUserId'
        | 'assignedAt'
        | 'escalatedAt'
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

  async openOf(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    type: TicketType = 'HELP',
  ): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(tickets)
      .where(
        and(
          eq(tickets.type, type),
          eq(tickets.workspaceId, workspaceId),
          eq(tickets.studentUserId, studentUserId),
          ne(tickets.status, 'CLOSED'),
        ),
      );
    return row?.n ?? 0;
  }

  /** The student's requests across teachers, newest activity first. */
  async ofStudent(
    tx: Tx,
    studentUserId: string,
    limit: number,
    type: TicketType = 'HELP',
  ): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(and(eq(tickets.type, type), eq(tickets.studentUserId, studentUserId)))
      .orderBy(desc(tickets.lastAt))
      .limit(limit);
  }

  /** The team's queue: the oldest waiting first, closed ones newest first. */
  async queue(
    tx: Tx,
    filter: { workspaceId: string; tab: HelpQueueTab; memberId: string; courseId?: string },
    page: { limit: number; offset: number },
  ): Promise<{ rows: TicketRow[]; total: number }> {
    // The workspace is named, not left to RLS: a member may also hold requests as a student.
    const where = and(
      isHelp,
      eq(tickets.workspaceId, filter.workspaceId),
      filter.tab === 'MINE'
        ? and(eq(tickets.assigneeUserId, filter.memberId), ne(tickets.status, 'CLOSED'))
        : eq(tickets.status, filter.tab),
      filter.courseId ? eq(tickets.courseId, filter.courseId) : undefined,
    );
    const rows = await tx
      .select()
      .from(tickets)
      .where(where)
      .orderBy(filter.tab === 'CLOSED' ? desc(tickets.lastAt) : asc(tickets.lastAt))
      .limit(page.limit)
      .offset(page.offset);
    const [total] = await tx.select({ n: count() }).from(tickets).where(where);
    return { rows, total: total?.n ?? 0 };
  }

  /**
   * Complaints of a workspace, those about the team only with `aboutTeam` (M6.4), or, in the
   * platform scope, every one taken to Lernova (M6.4b).
   */
  async complaints(
    tx: Tx,
    filter: { status: HelpStatus } & (
      { workspaceId: string; aboutTeam: boolean } | { escalated: true }
    ),
    page: { limit: number; offset: number },
  ): Promise<{ rows: TicketRow[]; total: number }> {
    const where = and(
      // As the index `tickets_escalated` has it.
      ne(tickets.type, 'HELP'),
      eq(tickets.status, filter.status),
      'escalated' in filter
        ? isNotNull(tickets.escalatedAt)
        : and(
            eq(tickets.workspaceId, filter.workspaceId),
            filter.aboutTeam ? undefined : ne(tickets.topic, 'STAFF'),
          ),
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
      .where(and(isHelp, eq(tickets.workspaceId, workspaceId), eq(tickets.status, 'NEW')));
    return row?.n ?? 0;
  }

  /** Open requests of this workspace the member holds. */
  async held(tx: Tx, workspaceId: string, memberId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(tickets)
      .where(
        and(
          isHelp,
          eq(tickets.workspaceId, workspaceId),
          eq(tickets.assigneeUserId, memberId),
          ne(tickets.status, 'CLOSED'),
        ),
      );
    return row?.n ?? 0;
  }

  /** The student's other requests with this teacher, newest activity first. */
  async othersOf(
    tx: Tx,
    row: Pick<TicketRow, 'id' | 'workspaceId' | 'studentUserId'>,
    limit: number,
  ): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(this.others(row))
      .orderBy(desc(tickets.lastAt))
      .limit(limit);
  }

  /** All of a student's requests with this teacher, newest activity first (M4.4b). */
  async byStudent(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    limit: number,
  ): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(
        and(isHelp, eq(tickets.workspaceId, workspaceId), eq(tickets.studentUserId, studentUserId)),
      )
      .orderBy(desc(tickets.lastAt))
      .limit(limit);
  }

  async countOthers(
    tx: Tx,
    row: Pick<TicketRow, 'id' | 'workspaceId' | 'studentUserId'>,
  ): Promise<number> {
    const [n] = await tx.select({ n: count() }).from(tickets).where(this.others(row));
    return n?.n ?? 0;
  }

  private others(row: Pick<TicketRow, 'id' | 'workspaceId' | 'studentUserId'>) {
    return and(
      isHelp,
      eq(tickets.workspaceId, row.workspaceId),
      eq(tickets.studentUserId, row.studentUserId),
      ne(tickets.id, row.id),
    );
  }

  /** Courses this workspace's requests are about, for the queue's filter. */
  async courses(tx: Tx, workspaceId: string): Promise<{ id: string; title: string }[]> {
    const rows = await tx
      .selectDistinctOn([tickets.courseId], {
        id: sql<string>`${tickets.courseId}`,
        title: sql<string>`${tickets.about}->>'courseTitle'`,
      })
      .from(tickets)
      .where(and(isHelp, eq(tickets.workspaceId, workspaceId)))
      .orderBy(tickets.courseId, desc(tickets.lastAt));
    return rows.sort((a, b) => a.title.localeCompare(b.title));
  }

  async addMessage(tx: Tx, data: NewTicketMessageRow): Promise<TicketMessageRow> {
    const [row] = await tx.insert(ticketMessages).values(data).returning();
    return row;
  }

  async addEvent(tx: Tx, data: NewTicketEventRow): Promise<void> {
    await tx.insert(ticketEvents).values(data);
  }

  /** The history, oldest first; for the student only the lines meant for them. */
  async events(
    tx: Tx,
    ticketId: string,
    skip: number,
    forStudent: boolean,
  ): Promise<TicketEventRow[]> {
    return tx
      .select()
      .from(ticketEvents)
      .where(
        and(
          eq(ticketEvents.ticketId, ticketId),
          forStudent ? eq(ticketEvents.forStudent, true) : undefined,
        ),
      )
      .orderBy(asc(ticketEvents.createdAt), asc(ticketEvents.id))
      .offset(skip);
  }

  /**
   * Oldest first; `skip` leaves out the first ones (messages are never removed). The team's notes
   * only with `withNotes` (RLS also keeps them from the student).
   */
  async messages(
    tx: Tx,
    ticketId: string,
    skip: number,
    withNotes: boolean,
  ): Promise<TicketMessageRow[]> {
    return tx
      .select()
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          withNotes ? undefined : eq(ticketMessages.internal, false),
        ),
      )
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

  /** Answered requests and complaints the sender left without a reply since `before`, across workspaces. */
  async answeredBefore(tx: Tx, before: Date, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.status, 'ANSWERED'),
          lt(tickets.answeredAt, before),
          // Lernova closes what was taken to it (M6.4b).
          or(isHelp, isNull(tickets.escalatedAt)),
        ),
      )
      .orderBy(asc(tickets.answeredAt))
      .limit(limit);
  }

  /**
   * Requests waiting for the team since before `before` that nobody was told about since the
   * student's last message, oldest first, across workspaces (M4.4a).
   */
  async waitingSince(tx: Tx, before: Date, limit: number): Promise<TicketRow[]> {
    return tx
      .select()
      .from(tickets)
      .where(
        and(
          isHelp,
          eq(tickets.status, 'NEW'),
          lt(tickets.lastAt, before),
          sql`(${tickets.lateToldAt} is null or ${tickets.lateToldAt} < ${tickets.lastAt})`,
        ),
      )
      .orderBy(asc(tickets.lastAt))
      .limit(limit);
  }

  async markLateTold(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(tickets)
      .set({ lateToldAt: sql`now()` })
      .where(inArray(tickets.id, ids));
  }

  /** Closed requests and complaints whose pictures are due to go, across workspaces. */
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
