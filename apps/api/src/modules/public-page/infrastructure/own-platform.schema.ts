import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// A teacher's own platform (M2.5, D84): one row per workspace, made on the owner's first save.
// `live_*` is what visitors get; `request_*` waits for the Super Admin (the first request, or a
// new name or address once live). The colour and the logo change at once.

export const ownPlatforms = pgTable(
  'own_platforms',
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    liveName: text(),
    liveAddress: text(),
    approvedAt: timestamptz(),
    requestName: text(),
    requestAddress: text(),
    // PENDING | REJECTED
    requestState: text(),
    requestReason: text(),
    requestedAt: timestamptz(),
    requestedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamptz(),
    decidedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    color: text().notNull().default('red'),
    // Key in the public photo storage; a new key on every change.
    logoRef: text(),
    suspendedAt: timestamptz(),
    suspendedReason: text(),
    suspendedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.requestedByUserId),
    index().on(t.decidedByUserId),
    index().on(t.suspendedByUserId),
    index('own_platforms_waiting')
      .on(t.requestedAt)
      .where(sql`${t.requestState} = 'PENDING'`),
    check('own_platforms_live', sql`(${t.liveName} is null) = (${t.liveAddress} is null)`),
    check(
      'own_platforms_request',
      sql`(${t.requestState} is null) = (${t.requestName} is null)
          and (${t.requestState} is null) = (${t.requestAddress} is null)
          and (${t.requestState} is null) = (${t.requestedAt} is null)
          and ${t.requestState} in ('PENDING', 'REJECTED')`,
    ),
    check(
      'own_platforms_suspended',
      sql`(${t.suspendedAt} is null) = (${t.suspendedReason} is null)`,
    ),
  ],
);

/**
 * Who holds each address: the live one, a waiting request, or one given up that still sends
 * visitors on for a while. The address is the key, so two teachers can never hold the same one.
 * Anyone may read it (like a page address); only the workspace or the Super Admin may write.
 */
export const platformAddresses = pgTable(
  'platform_addresses',
  {
    address: text().primaryKey(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    // LIVE | REQUESTED | OLD
    kind: text().notNull(),
    // Only for OLD: after this the address is free again.
    until: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId),
    check('platform_addresses_kind', sql`${t.kind} in ('LIVE', 'REQUESTED', 'OLD')`),
    check('platform_addresses_until', sql`(${t.kind} = 'OLD') = (${t.until} is not null)`),
  ],
);

export type OwnPlatformRow = typeof ownPlatforms.$inferSelect;
