import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * A live class (M7.1, D108), keyed by its outline item (`lessons.kind = 'LIVE'`). Its state is
 * worked out from its times (`liveState` in the shared package).
 */
export const liveClasses = pgTable(
  'live_classes',
  {
    lessonId: uuid()
      .primaryKey()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    // Null until the teacher sets a time; students do not see it before.
    startsAt: timestamptz(),
    durationMinutes: integer().notNull().default(60),
    // The first and the last time the teacher opened it (a class ended by mistake opens again).
    startedAt: timestamptz(),
    openedAt: timestamptz(),
    endedAt: timestamptz(),
    // The worker's marks (M7.2): students reminded of this time, and a host last seen in the room.
    remindedAt: timestamptz(),
    hostSeenAt: timestamptz(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    check('live_classes_duration', sql`${t.durationMinutes} between 10 and 300`),
    check('live_classes_opened', sql`(${t.startedAt} is null) = (${t.openedAt} is null)`),
    check('live_classes_ended', sql`${t.endedAt} is null or ${t.openedAt} is not null`),
  ],
);

/**
 * A visit to a class's room (M7.2), one row per connection as the meeting server names it. The
 * worker looks at open rooms every minute: `joinedAt` is the server's, `lastSeenAt` the last look.
 * The team's visits are not kept.
 */
export const liveVisits = pgTable(
  'live_visits',
  {
    lessonId: uuid()
      .notNull()
      .references(() => liveClasses.lessonId, { onDelete: 'cascade' }),
    session: text().notNull(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    joinedAt: timestamptz().notNull(),
    lastSeenAt: timestamptz().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lessonId, t.session] }),
    index().on(t.workspaceId),
    index().on(t.userId),
  ],
);

export type LiveRow = typeof liveClasses.$inferSelect;
