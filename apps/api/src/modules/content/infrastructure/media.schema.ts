import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  pgEnum,
  pgTable,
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
 * One stored file. `provider` names the storage that holds it (`LOCAL` disk now; Bunny Stream for
 * videos and S3-compatible storage for files later) and `provider_ref` its key there. Removed files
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

export type MediaAssetRow = typeof mediaAssets.$inferSelect;
export type LessonMediaRow = typeof lessonMedia.$inferSelect;
