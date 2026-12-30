import { Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { liveClasses, type LiveRow } from './live.schema.js';

/** Data access for live classes (M7.1), in a transaction scoped to the teacher's workspace. */
@Injectable()
export class LiveRepository {
  async insert(tx: Tx, data: { lessonId: string; workspaceId: string }): Promise<void> {
    await tx.insert(liveClasses).values(data);
  }

  async find(tx: Tx, lessonId: string): Promise<LiveRow | undefined> {
    const [row] = await tx.select().from(liveClasses).where(eq(liveClasses.lessonId, lessonId));
    return row;
  }

  async findMany(tx: Tx, lessonIds: string[]): Promise<LiveRow[]> {
    if (!lessonIds.length) return [];
    return tx.select().from(liveClasses).where(inArray(liveClasses.lessonId, lessonIds));
  }

  async update(
    tx: Tx,
    lessonId: string,
    data: Partial<Omit<LiveRow, 'lessonId' | 'workspaceId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<LiveRow> {
    const [row] = await tx
      .update(liveClasses)
      .set(data)
      .where(eq(liveClasses.lessonId, lessonId))
      .returning();
    return row;
  }
}
