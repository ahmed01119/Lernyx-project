import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import type { BundledPage } from '../domain/book-pages.js';
import { courses } from './content.schema.js';
import { mediaAssets } from './media.schema.js';

// Books (section 8.2 `books`, M1.6, D77): a PDF with a cover and free sample pages. Selling them
// is M2; versions of a book (`book_versions`) are M9, so for now a new file replaces the old one.

export const bookStatus = pgEnum('book_status', ['DRAFT', 'PUBLISHED', 'ARCHIVED']);

/** A book of one workspace. Removed books are kept (`deleted_at`) for the audit trail. */
export const books = pgTable(
  'books',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    status: bookStatus().notNull().default('DRAFT'),
    publishedAt: timestamptz(),
    title: text().notNull(),
    description: text(),
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'restrict' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    // Public picture key (the public page's photo storage).
    coverRef: text(),
    // The ready PDF, the sample cut from it, and an upload in progress.
    fileAssetId: uuid().references(() => mediaAssets.id, { onDelete: 'restrict' }),
    sampleAssetId: uuid().references(() => mediaAssets.id, { onDelete: 'restrict' }),
    uploadAssetId: uuid().references(() => mediaAssets.id, { onDelete: 'restrict' }),
    pageCount: integer(),
    samplePages: integer().notNull().default(0),
    // Shown on the book's page only: no stock or shipping (D39).
    alsoPrinted: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index('books_by_workspace')
      .on(t.workspaceId, t.id.desc())
      .where(sql`${t.deletedAt} is null`),
    index().on(t.gradeLevelId),
    index().on(t.subjectId),
    index().on(t.createdByUserId),
    check('books_sample_pages', sql`${t.samplePages} between 0 and 20`),
    check('books_published_at', sql`(${t.status} = 'DRAFT') = (${t.publishedAt} is null)`),
    check('books_published_has_file', sql`${t.status} = 'DRAFT' or ${t.fileAssetId} is not null`),
  ],
);

/** Courses a book goes with ("the course's book"). */
export const bookCourses = pgTable(
  'book_courses',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    bookId: uuid()
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.courseId] }), index().on(t.courseId)],
);

/**
 * A book's PDF cut into one-page PDFs, kept one after another in one stored file (M2.4b). Made from
 * the book's file, so it is not counted in the teacher's storage and goes away with that file.
 */
export const bookBundles = pgTable(
  'book_bundles',
  {
    mediaAssetId: uuid()
      .primaryKey()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    ref: text().notNull(),
    pages: jsonb().$type<BundledPage[]>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.workspaceId)],
);

/** Where a student stopped in a book. */
export const readingProgress = pgTable(
  'reading_progress',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    bookId: uuid()
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    page: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.bookId] }),
    index().on(t.bookId),
    index().on(t.workspaceId),
    check('reading_progress_page', sql`${t.page} >= 1`),
  ],
);

export type ReadingProgressRow = typeof readingProgress.$inferSelect;
export type BookBundleRow = typeof bookBundles.$inferSelect;
export type BookRow = typeof books.$inferSelect;
