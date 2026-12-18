import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { courses, lessons } from './content.schema.js';
import { mediaAssets } from './media.schema.js';

// Watching and progress (M1.5, section 8.2 `lesson_progress`). Progress belongs to the student and
// the lesson; removing a lesson removes its progress. Watch sessions stay for the record (F1).

/** One student × one video: which pieces were watched ('0'/'1' per 5 s) and where they stopped. */
export const mediaProgress = pgTable(
  'media_progress',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    mediaAssetId: uuid()
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    watchedPieces: text().notNull().default(''),
    watchedSeconds: integer().notNull().default(0),
    positionSeconds: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mediaAssetId] }),
    index().on(t.lessonId),
    index().on(t.workspaceId),
  ],
);

/** One student × one lesson: share watched, last video, and when it was done. */
export const lessonProgress = pgTable(
  'lesson_progress',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'restrict' }),
    percent: integer().notNull().default(0),
    lastMediaId: uuid().references(() => mediaAssets.id, { onDelete: 'set null' }),
    completedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.lessonId] }),
    index().on(t.lessonId),
    index().on(t.workspaceId),
    // "Continue where you stopped": a student's latest lessons.
    index().on(t.userId, t.updatedAt),
  ],
);

/** One time a video was played: who, from which session and address, and how long. */
export const watchSessions = pgTable(
  'watch_sessions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    mediaAssetId: uuid()
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    lessonId: uuid().references(() => lessons.id, { onDelete: 'set null' }),
    // The sign-in session (device) it was played from.
    authSessionId: uuid(),
    ip: text(),
    userAgent: text(),
    // Teacher's team previewing: kept, but never counted as watching.
    isStaff: boolean().notNull().default(false),
    watchedSeconds: integer().notNull().default(0),
    startedAt: timestamptz().notNull().defaultNow(),
    lastSeenAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.startedAt),
    index().on(t.userId, t.startedAt),
    index().on(t.mediaAssetId),
    index()
      .on(t.lessonId)
      .where(sql`${t.lessonId} is not null`),
  ],
);

export type MediaProgressRow = typeof mediaProgress.$inferSelect;
export type LessonProgressRow = typeof lessonProgress.$inferSelect;
export type WatchSessionRow = typeof watchSessions.$inferSelect;
