import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { assistantStops } from './assistant.schema.js';

/** The assistant's own data (M10.4). Runs in the caller's transaction. */
@Injectable()
export class AssistantRepository {
  async isStopped(tx: Tx, workspaceId: string, studentUserId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: assistantStops.studentUserId })
      .from(assistantStops)
      .where(this.one(workspaceId, studentUserId));
    return !!row;
  }

  /** False when it was so already. */
  async stop(
    tx: Tx,
    row: { workspaceId: string; studentUserId: string; byUserId: string },
  ): Promise<boolean> {
    const rows = await tx
      .insert(assistantStops)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: assistantStops.studentUserId });
    return rows.length > 0;
  }

  async giveBack(tx: Tx, workspaceId: string, studentUserId: string): Promise<boolean> {
    const rows = await tx
      .delete(assistantStops)
      .where(this.one(workspaceId, studentUserId))
      .returning({ id: assistantStops.studentUserId });
    return rows.length > 0;
  }

  private one(workspaceId: string, studentUserId: string) {
    return and(
      eq(assistantStops.workspaceId, workspaceId),
      eq(assistantStops.studentUserId, studentUserId),
    );
  }
}
