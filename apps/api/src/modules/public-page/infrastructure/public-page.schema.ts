import { boolean, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps } from '../../../database/columns.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// A teacher's public page (M1.4, section 6 "Public page"): what the teacher writes about
// themselves, the photo and the contacts. One row per workspace, made on the first save.

export const workspaceProfiles = pgTable('workspace_profiles', {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  headline: text(),
  bio: text(),
  // Key of the photo in the photo storage; a new key on every change, so caches never go stale.
  photoRef: text(),
  // E.164 (+2010…).
  whatsapp: text(),
  facebookUrl: text(),
  youtubeUrl: text(),
  tiktokUrl: text(),
  telegramUrl: text(),
  // Listed in the platform's teacher directory for students (D102); on unless the owner turns it off.
  inDirectory: boolean().notNull().default(true),
  // A center takes booking requests from its page (M5.5d, D106); on unless the owner turns it off.
  acceptsBookings: boolean().notNull().default(true),
  version: integer().notNull().default(1),
  ...timestamps,
});

export type WorkspaceProfileRow = typeof workspaceProfiles.$inferSelect;
