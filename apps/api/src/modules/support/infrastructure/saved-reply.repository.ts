import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { cannedResponses, type CannedResponseRow } from './support.schema.js';

/** The team's saved replies (M4.3b-2). Every method runs in the caller's transaction. */
@Injectable()
export class SavedReplyRepository {
  async list(tx: Tx, workspaceId: string): Promise<CannedResponseRow[]> {
    return tx
      .select()
      .from(cannedResponses)
      .where(eq(cannedResponses.workspaceId, workspaceId))
      .orderBy(asc(cannedResponses.title), asc(cannedResponses.id));
  }

  async count(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(cannedResponses)
      .where(eq(cannedResponses.workspaceId, workspaceId));
    return row?.n ?? 0;
  }

  async insert(
    tx: Tx,
    data: { workspaceId: string; title: string; body: string; userId: string },
  ): Promise<CannedResponseRow> {
    const [row] = await tx
      .insert(cannedResponses)
      .values({
        workspaceId: data.workspaceId,
        title: data.title,
        body: data.body,
        createdByUserId: data.userId,
        updatedByUserId: data.userId,
      })
      .returning();
    return row;
  }

  async update(
    tx: Tx,
    workspaceId: string,
    id: string,
    data: { title: string; body: string; userId: string },
  ): Promise<CannedResponseRow | undefined> {
    const [row] = await tx
      .update(cannedResponses)
      .set({ title: data.title, body: data.body, updatedByUserId: data.userId })
      .where(and(eq(cannedResponses.workspaceId, workspaceId), eq(cannedResponses.id, id)))
      .returning();
    return row;
  }

  async remove(tx: Tx, workspaceId: string, id: string): Promise<boolean> {
    const rows = await tx
      .delete(cannedResponses)
      .where(and(eq(cannedResponses.workspaceId, workspaceId), eq(cannedResponses.id, id)))
      .returning({ id: cannedResponses.id });
    return rows.length > 0;
  }

  /** Serialises additions in one workspace, so the limit holds. */
  async lockWorkspace(tx: Tx, workspaceId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`saved-replies:${workspaceId}`}, 0))`,
    );
  }
}
