import { NOTIFICATION_KINDS, type NotificationParams } from '@edu/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * One in-app notification for one person (M4.2, D91). A student's come from many workspaces, so
 * it belongs to its person; the workspace it came from is kept for the team's scope and cleanup.
 * `group_key` folds like ones together while unread (count goes up); `dedupe_key` makes a
 * notification sent by the worker arrive once only, whatever happens to it.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid().references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text({ enum: NOTIFICATION_KINDS }).notNull(),
    params: jsonb().$type<NotificationParams>().notNull().default({}),
    link: text(),
    groupKey: text(),
    dedupeKey: text(),
    count: integer().notNull().default(1),
    readAt: timestamptz(),
    /** When it last happened: set on insert and when another folds in, not when it is read. */
    lastAt: timestamptz().notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index('notifications_by_user').on(t.userId, t.lastAt.desc(), t.id.desc()),
    index('notifications_unread')
      .on(t.userId)
      .where(sql`${t.readAt} is null`),
    index().on(t.workspaceId),
    uniqueIndex('notifications_group_open')
      .on(t.userId, t.groupKey)
      .where(sql`${t.readAt} is null and ${t.groupKey} is not null`),
    uniqueIndex('notifications_once')
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    check('notifications_count', sql`${t.count} >= 1`),
  ],
);

export type NotificationRow = typeof notifications.$inferSelect;
