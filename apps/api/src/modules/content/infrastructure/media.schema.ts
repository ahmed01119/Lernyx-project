import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { lessons } from './content.schema.js';

// Media (section 8.2 `media_assets`, M1.2, D18, D77): every stored file, whatever uses it.

export const mediaKind = pgEnum('media_kind', ['VIDEO', 'DOCUMENT']);
export const mediaStatus = pgEnum('media_status', ['UPLOADING', 'PROCESSING', 'READY', 'FAILED']);

/**
 * One stored file. `provider` names the storage that holds it (`LOCAL`: our own, on the
 * disk or moved since to the bucket) and `provider_ref` its key there. Removed files
 * keep their row (`deleted_at`) for the audit trail; the bytes are deleted.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: mediaKind().notNull(),
    status: mediaStatus().notNull().default('UPLOADING'),
    provider: text().notNull(),
    providerRef: text().notNull(),
    fileName: text().notNull(),
    contentType: text().notNull(),
    // Declared at upload start and checked at the end; counted against the plan's storage.
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    durationSeconds: integer(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    readyAt: timestamptz(),
    deletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Storage used by a workspace.
    index('media_assets_live_by_workspace')
      .on(t.workspaceId)
      .where(sql`${t.deletedAt} is null`),
    index().on(t.createdByUserId),
  ],
);

/** Media of a lesson, in `position` order. */
export const lessonMedia = pgTable(
  'lesson_media',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    mediaAssetId: uuid()
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    position: integer().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.mediaAssetId),
    index().on(t.lessonId, t.position),
    index().on(t.workspaceId),
  ],
);

export const fileScanState = pgEnum('file_scan_state', ['WAITING', 'CLEAN', 'INFECTED']);

/**
 * Whether a stored file was scanned for malware (M12.3b), by its key in the storage: files with and
 * without a `media_assets` row alike. Videos have none.
 */
export const fileScans = pgTable(
  'file_scans',
  {
    ref: text().primaryKey(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'cascade' }),
    /** Who sent it: they may open it before it is scanned. Null: not known, or made by us. */
    senderUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** As its sender named it; null for a picture. */
    fileName: text(),
    state: fileScanState().notNull().default('WAITING'),
    /** Times the scanner was asked and could not say. */
    tries: smallint().notNull().default(0),
    scannedAt: timestamptz(),
    /** What was found in it. */
    found: text(),
    ...timestamps,
  },
  (t) => [
    index('file_scans_waiting')
      .on(t.tries, t.createdAt)
      .where(sql`${t.state} = 'WAITING'`),
    index().on(t.workspaceId),
    index().on(t.senderUserId),
  ],
);

export const videoStreamState = pgEnum('video_stream_state', [
  'SENDING',
  'ENCODING',
  'READY',
  'FAILED',
]);

/**
 * A video's copy at the video service (M12.3c, D18), made in several qualities from the file we
 * keep. Only the worker writes here; a video without a READY copy plays from our own file.
 */
export const videoStreams = pgTable(
  'video_streams',
  {
    mediaAssetId: uuid()
      .primaryKey()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    /** The service's own id; null before there is a copy, and after a bad one was deleted. */
    videoId: uuid(),
    state: videoStreamState().notNull().default('SENDING'),
    tries: smallint().notNull().default(0),
    /** SHA-256 of the bytes sent, to compare with what the service says it received. */
    sha256: text(),
    sentAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index('video_streams_encoding')
      .on(t.sentAt)
      .where(sql`${t.state} = 'ENCODING'`),
    index().on(t.workspaceId),
  ],
);

export type VideoStreamRow = typeof videoStreams.$inferSelect;
export type FileScanRow = typeof fileScans.$inferSelect;
export type MediaAssetRow = typeof mediaAssets.$inferSelect;
export type LessonMediaRow = typeof lessonMedia.$inferSelect;
