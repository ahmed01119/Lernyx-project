import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
import { mediaAssets } from '../../content/infrastructure/media.schema.js';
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
    // Recording (M7.3): starts by itself, and the lesson its videos went to.
    record: boolean().notNull().default(false),
    recordingLessonId: uuid().references(() => lessons.id, { onDelete: 'set null' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.recordingLessonId),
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

/**
 * A recording sent from a host's browser as the class goes (M7.3). Its bytes are in the media
 * storage under `mediaAssetId`; once finished the video joins the class's recording lesson.
 */
export const liveRecordings = pgTable(
  'live_recordings',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    // Null: the class was deleted while it was being recorded.
    lessonId: uuid().references(() => liveClasses.lessonId, { onDelete: 'set null' }),
    mediaAssetId: uuid()
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** When more of it was last seen in the storage. */
    grewAt: timestamptz().notNull().defaultNow(),
    finishedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.lessonId),
    uniqueIndex().on(t.mediaAssetId),
    index().on(t.userId),
    // What the worker looks after.
    index('live_recordings_open')
      .on(t.grewAt)
      .where(sql`${t.finishedAt} is null`),
  ],
);

export type RecordingRow = typeof liveRecordings.$inferSelect;
export type LiveRow = typeof liveClasses.$inferSelect;
