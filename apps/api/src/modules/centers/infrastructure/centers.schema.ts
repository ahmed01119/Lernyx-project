import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Centers (section 8.2, M5.1, D96): a center's branches and the rooms in each.

/**
 * A center's branch. Archived instead of deleted, because groups, sessions and attendance will
 * point at it (M5.3+); an archived branch does not count against the plan's limit.
 */
export const branches = pgTable(
  'branches',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    // A code from GOVERNORATES in the shared package.
    governorate: text().notNull(),
    area: text(),
    address: text(),
    phone: text(),
    mapUrl: text(),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Rooms point at (id, workspace_id), so a room cannot sit in another center's branch.
    unique('branches_id_workspace').on(t.id, t.workspaceId),
    uniqueIndex('branches_name_unique')
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index().on(t.workspaceId, t.createdAt),
    check('branches_name', sql`char_length(${t.name}) between 2 and 60`),
  ],
);

/** A room in a branch, with its seats (M5.3 warns when a group is larger). */
export const rooms = pgTable(
  'rooms',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    branchId: uuid().notNull(),
    name: text().notNull(),
    seats: integer().notNull(),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'rooms_branch_fk',
      columns: [t.branchId, t.workspaceId],
      foreignColumns: [branches.id, branches.workspaceId],
    }).onDelete('restrict'),
    uniqueIndex('rooms_name_unique')
      .on(t.branchId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index().on(t.branchId, t.workspaceId),
    index().on(t.workspaceId),
    check('rooms_seats', sql`${t.seats} between 1 and 500`),
    check('rooms_name', sql`char_length(${t.name}) between 1 and 40`),
  ],
);

export type BranchRow = typeof branches.$inferSelect;
export type NewBranchRow = typeof branches.$inferInsert;
export type RoomRow = typeof rooms.$inferSelect;
export type NewRoomRow = typeof rooms.$inferInsert;
