import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { type WorkspaceProfileRow, workspaceProfiles } from './public-page.schema.js';

type ProfileFields = Omit<WorkspaceProfileRow, 'workspaceId' | 'createdAt' | 'updatedAt'>;

/** Data access for public pages. `workspace_profiles` is row-level secured by workspace. */
@Injectable()
export class PublicPageRepository {
  async workspace(tx: Tx, id: string): Promise<{ name: string; slug: string } | undefined> {
    const [row] = await tx
      .select({ name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.id, id));
    return row;
  }

  /** The profile, locked for the rest of the transaction when `lock` is set. */
  async profile(
    tx: Tx,
    workspaceId: string,
    lock = false,
  ): Promise<WorkspaceProfileRow | undefined> {
    const query = tx
      .select()
      .from(workspaceProfiles)
      .where(eq(workspaceProfiles.workspaceId, workspaceId));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /** Writes the profile, creating it on the first save. */
  async save(tx: Tx, workspaceId: string, data: ProfileFields): Promise<WorkspaceProfileRow> {
    const [row] = await tx
      .insert(workspaceProfiles)
      .values({ workspaceId, ...data })
      .onConflictDoUpdate({ target: workspaceProfiles.workspaceId, set: data })
      .returning();
    return row;
  }
}
