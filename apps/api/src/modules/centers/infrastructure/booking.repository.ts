import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, lte } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type BookingRow, groupBookings, studyGroups } from './centers.schema.js';

/**
 * Booking requests from a center's page (M5.5d). Runs in the caller's transaction: in the center's
 * scope, except `ownPending`, which reads the student's own requests outside any workspace, and
 * `due`, which the worker runs across centers.
 */
@Injectable()
export class BookingRepository {
  async insert(
    tx: Tx,
    data: Pick<
      BookingRow,
      'workspaceId' | 'groupId' | 'userId' | 'fullName' | 'phone' | 'kind' | 'expiresAt'
    >,
  ): Promise<BookingRow> {
    const [row] = await tx.insert(groupBookings).values(data).returning();
    return row;
  }

  async find(tx: Tx, workspaceId: string, id: string): Promise<BookingRow | undefined> {
    const [row] = await tx
      .select()
      .from(groupBookings)
      .where(and(eq(groupBookings.id, id), eq(groupBookings.workspaceId, workspaceId)));
    return row;
  }

  async pendingFor(tx: Tx, groupId: string, userId: string): Promise<BookingRow | undefined> {
    const [row] = await tx
      .select()
      .from(groupBookings)
      .where(
        and(
          eq(groupBookings.groupId, groupId),
          eq(groupBookings.userId, userId),
          eq(groupBookings.status, 'PENDING'),
        ),
      );
    return row;
  }

  /** The student's open requests in the scoped center. */
  async pendingCountOf(tx: Tx, workspaceId: string, userId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(groupBookings)
      .where(
        and(
          eq(groupBookings.workspaceId, workspaceId),
          eq(groupBookings.userId, userId),
          eq(groupBookings.status, 'PENDING'),
        ),
      );
    return row?.n ?? 0;
  }

  /** The center's open requests, oldest first, with their group. */
  async pending(tx: Tx, workspaceId: string) {
    return tx
      .select({
        id: groupBookings.id,
        kind: groupBookings.kind,
        fullName: groupBookings.fullName,
        phone: groupBookings.phone,
        createdAt: groupBookings.createdAt,
        expiresAt: groupBookings.expiresAt,
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        capacity: studyGroups.capacity,
      })
      .from(groupBookings)
      .innerJoin(studyGroups, eq(studyGroups.id, groupBookings.groupId))
      .where(and(eq(groupBookings.workspaceId, workspaceId), eq(groupBookings.status, 'PENDING')))
      .orderBy(asc(groupBookings.createdAt), asc(groupBookings.id));
  }

  async pendingCount(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(groupBookings)
      .where(and(eq(groupBookings.workspaceId, workspaceId), eq(groupBookings.status, 'PENDING')));
    return row?.n ?? 0;
  }

  /** Answers an open request; false when it was answered already. */
  async decide(
    tx: Tx,
    id: string,
    status: 'CONFIRMED' | 'WAITLISTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED',
    decidedByUserId: string | null,
    declineReason: string | null = null,
  ): Promise<boolean> {
    const rows = await tx
      .update(groupBookings)
      .set({ status, decidedByUserId, declineReason, decidedAt: new Date() })
      .where(and(eq(groupBookings.id, id), eq(groupBookings.status, 'PENDING')))
      .returning({ id: groupBookings.id });
    return rows.length > 0;
  }

  // ---- The student's side, outside any workspace ----

  async ownPending(tx: Tx, userId: string) {
    return tx
      .select()
      .from(groupBookings)
      .where(and(eq(groupBookings.userId, userId), eq(groupBookings.status, 'PENDING')))
      .orderBy(asc(groupBookings.createdAt));
  }

  async groupsOf(tx: Tx, groupIds: string[]) {
    if (!groupIds.length) return [];
    return tx
      .select({ id: studyGroups.id, name: studyGroups.name, mode: studyGroups.mode })
      .from(studyGroups)
      .where(inArray(studyGroups.id, groupIds));
  }

  // ---- The worker ----

  /** Open requests past their end, across centers (platform scope). */
  async due(tx: Tx, now: Date, limit: number) {
    return tx
      .select({
        id: groupBookings.id,
        workspaceId: groupBookings.workspaceId,
        groupId: groupBookings.groupId,
        userId: groupBookings.userId,
      })
      .from(groupBookings)
      .where(and(eq(groupBookings.status, 'PENDING'), lte(groupBookings.expiresAt, now)))
      .orderBy(asc(groupBookings.expiresAt))
      .limit(limit);
  }

  /** Capacities of the given groups, for the page's place badges. */
  async capacities(tx: Tx, groupIds: string[]): Promise<Map<string, number>> {
    if (!groupIds.length) return new Map();
    const rows = await tx
      .select({ id: studyGroups.id, capacity: studyGroups.capacity })
      .from(studyGroups)
      .where(inArray(studyGroups.id, groupIds));
    return new Map(rows.map((r) => [r.id, r.capacity]));
  }
}
