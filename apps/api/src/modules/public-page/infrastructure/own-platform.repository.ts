import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { type OwnPlatformRow, ownPlatforms, platformAddresses } from './own-platform.schema.js';

type PlatformFields = Partial<Omit<OwnPlatformRow, 'workspaceId' | 'createdAt' | 'updatedAt'>>;
export type AddressKind = 'LIVE' | 'REQUESTED' | 'OLD';

/** Data access for own platforms (M2.5). Rows are row-level secured; addresses are readable by all. */
@Injectable()
export class OwnPlatformRepository {
  async workspace(tx: Tx, id: string) {
    const [row] = await tx
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        type: workspaces.type,
      })
      .from(workspaces)
      .where(eq(workspaces.id, id));
    return row;
  }

  /** The workspace behind a platform, while it is active. */
  async activeWorkspace(tx: Tx, id: string) {
    const [row] = await tx
      .select({ id: workspaces.id, slug: workspaces.slug, type: workspaces.type })
      .from(workspaces)
      .where(
        and(eq(workspaces.id, id), eq(workspaces.status, 'ACTIVE'), isNull(workspaces.deletedAt)),
      );
    return row;
  }

  async platform(tx: Tx, workspaceId: string, lock = false): Promise<OwnPlatformRow | undefined> {
    const query = tx.select().from(ownPlatforms).where(eq(ownPlatforms.workspaceId, workspaceId));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /**
   * Writes the row, creating it on the first save, and moves its version on. An update first:
   * a part of a row would not pass the table's checks as a new row.
   */
  async save(tx: Tx, workspaceId: string, data: PlatformFields): Promise<OwnPlatformRow> {
    const [updated] = await tx
      .update(ownPlatforms)
      .set({ ...data, version: sql`${ownPlatforms.version} + 1` })
      .where(eq(ownPlatforms.workspaceId, workspaceId))
      .returning();
    if (updated) return updated;
    const [row] = await tx
      .insert(ownPlatforms)
      .values({ workspaceId, ...data })
      .returning();
    return row;
  }

  /** One request for addresses at a time, so two teachers cannot take one in the same moment. */
  async lockAddresses(tx: Tx): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('platform_addresses'))`);
  }

  async holder(tx: Tx, address: string) {
    const [row] = await tx
      .select()
      .from(platformAddresses)
      .where(eq(platformAddresses.address, address));
    return row;
  }

  /** The workspace whose page address this is, other than `exceptId`. */
  async slugOwner(tx: Tx, slug: string, exceptId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.slug, slug), isNull(workspaces.deletedAt)));
    return row && row.id !== exceptId ? row.id : undefined;
  }

  async hold(
    tx: Tx,
    address: string,
    workspaceId: string,
    kind: AddressKind,
    until: Date | null = null,
  ): Promise<void> {
    await tx
      .insert(platformAddresses)
      .values({ address, workspaceId, kind, until })
      .onConflictDoUpdate({ target: platformAddresses.address, set: { workspaceId, kind, until } });
  }

  async release(tx: Tx, address: string): Promise<void> {
    await tx.delete(platformAddresses).where(eq(platformAddresses.address, address));
  }

  /** For the Super Admin: platforms with their workspace, waiting requests first. */
  async list(tx: Tx, state: 'pending' | 'live' | 'all') {
    return tx
      .select({
        platform: ownPlatforms,
        workspace: {
          id: workspaces.id,
          name: workspaces.name,
          slug: workspaces.slug,
          type: workspaces.type,
        },
      })
      .from(ownPlatforms)
      .innerJoin(workspaces, eq(workspaces.id, ownPlatforms.workspaceId))
      .where(
        state === 'pending'
          ? eq(ownPlatforms.requestState, 'PENDING')
          : state === 'live'
            ? isNotNull(ownPlatforms.liveAddress)
            : undefined,
      )
      .orderBy(
        sql`${ownPlatforms.requestState} = 'PENDING' desc`,
        state === 'pending' ? ownPlatforms.requestedAt : desc(ownPlatforms.updatedAt),
      )
      .limit(200);
  }

  async countWaiting(tx: Tx): Promise<number> {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ownPlatforms)
      .where(eq(ownPlatforms.requestState, 'PENDING'));
    return row.n;
  }
}
