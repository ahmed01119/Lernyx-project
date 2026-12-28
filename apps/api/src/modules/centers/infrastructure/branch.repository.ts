import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  branches,
  type BranchRow,
  type NewBranchRow,
  type NewRoomRow,
  rooms,
  type RoomRow,
} from './centers.schema.js';

export interface BranchWithRooms {
  branch: BranchRow;
  rooms: number;
  seats: number;
}

type BranchFields = Pick<
  NewBranchRow,
  'name' | 'governorate' | 'area' | 'address' | 'phone' | 'mapUrl'
>;

/** A center's branches and rooms (M5.1). Every method runs in the caller's transaction. */
@Injectable()
export class BranchRepository {
  /** Open or archived branches, oldest first, with their open rooms and seats. */
  async list(tx: Tx, workspaceId: string, archived: boolean): Promise<BranchWithRooms[]> {
    const rows = await tx
      .select({
        branch: branches,
        rooms: sql<number>`count(${rooms.id})::int`,
        seats: sql<number>`coalesce(sum(${rooms.seats}), 0)::int`,
      })
      .from(branches)
      .leftJoin(rooms, and(eq(rooms.branchId, branches.id), isNull(rooms.archivedAt)))
      .where(
        and(
          eq(branches.workspaceId, workspaceId),
          archived ? isNotNull(branches.archivedAt) : isNull(branches.archivedAt),
        ),
      )
      .groupBy(branches.id)
      .orderBy(asc(branches.createdAt), asc(branches.id));
    return rows;
  }

  async find(tx: Tx, workspaceId: string, id: string): Promise<BranchRow | undefined> {
    const [row] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.workspaceId, workspaceId), eq(branches.id, id)));
    return row;
  }

  async countOpen(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(branches)
      .where(and(eq(branches.workspaceId, workspaceId), isNull(branches.archivedAt)));
    return row?.n ?? 0;
  }

  async insert(tx: Tx, workspaceId: string, data: BranchFields): Promise<BranchRow> {
    const [row] = await tx
      .insert(branches)
      .values({ ...data, workspaceId })
      .returning();
    return row;
  }

  async update(
    tx: Tx,
    workspaceId: string,
    id: string,
    data: Partial<BranchFields> & { archivedAt?: Date | null },
  ): Promise<BranchRow | undefined> {
    const [row] = await tx
      .update(branches)
      .set(data)
      .where(and(eq(branches.workspaceId, workspaceId), eq(branches.id, id)))
      .returning();
    return row;
  }

  /** Every room of a branch, open ones first, then by name. */
  async listRooms(tx: Tx, workspaceId: string, branchId: string): Promise<RoomRow[]> {
    return tx
      .select()
      .from(rooms)
      .where(and(eq(rooms.workspaceId, workspaceId), eq(rooms.branchId, branchId)))
      .orderBy(sql`${rooms.archivedAt} is not null`, asc(rooms.name), asc(rooms.id));
  }

  async countRooms(tx: Tx, workspaceId: string, branchId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(rooms)
      .where(and(eq(rooms.workspaceId, workspaceId), eq(rooms.branchId, branchId)));
    return row?.n ?? 0;
  }

  async findRoom(tx: Tx, workspaceId: string, id: string): Promise<RoomRow | undefined> {
    const [row] = await tx
      .select()
      .from(rooms)
      .where(and(eq(rooms.workspaceId, workspaceId), eq(rooms.id, id)));
    return row;
  }

  async insertRoom(
    tx: Tx,
    data: Pick<NewRoomRow, 'workspaceId' | 'branchId' | 'name' | 'seats'>,
  ): Promise<RoomRow> {
    const [row] = await tx.insert(rooms).values(data).returning();
    return row;
  }

  async updateRoom(
    tx: Tx,
    workspaceId: string,
    id: string,
    data: Partial<Pick<NewRoomRow, 'name' | 'seats'>> & { archivedAt?: Date | null },
  ): Promise<RoomRow | undefined> {
    const [row] = await tx
      .update(rooms)
      .set(data)
      .where(and(eq(rooms.workspaceId, workspaceId), eq(rooms.id, id)))
      .returning();
    return row;
  }

  /** Serialises branch additions and restores in one center, so the plan's limit holds. */
  async lockWorkspace(tx: Tx, workspaceId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`branches:${workspaceId}`}, 0))`,
    );
  }
}
