import { z } from 'zod';

// Books (M1.6, D77): PDF books and notes a teacher shows on their page, with a cover and free
// sample pages. Selling them comes with M2; versions of a book with M9.

export const BOOK_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type BookStatus = (typeof BOOK_STATUSES)[number];

/** Free sample pages a teacher may offer (approved: 0 to 20). */
export const SAMPLE_PAGES_MAX = 20;
/** Courses one book may go with. */
export const BOOK_COURSES_MAX = 20;
/** Books one workspace may hold (they are listed in one go). */
export const BOOKS_PER_WORKSPACE = 200;
/** The cover is cropped to a book's shape (3:4) at this size. */
export const COVER_WIDTH_PX = 600;
export const COVER_HEIGHT_PX = 800;

const title = z.string().trim().min(2, 'TOO_SHORT').max(120, 'TOO_LONG');
const description = z.string().trim().max(2000, 'TOO_LONG');
const id = z.uuid('INVALID');

export const createBookSchema = z.object({
  title,
  gradeLevelId: id,
  subjectId: id,
  description: description.optional(),
});

/** Every field is optional; `version` is the one the client last read (section 9.5). */
export const updateBookSchema = z.object({
  version: z.number().int().min(1),
  title: title.optional(),
  gradeLevelId: id.optional(),
  subjectId: id.optional(),
  description: description.optional(),
  samplePages: z.number().int().min(0, 'INVALID').max(SAMPLE_PAGES_MAX, 'TOO_MANY').optional(),
  alsoPrinted: z.boolean().optional(),
  courseIds: z
    .array(id)
    .max(BOOK_COURSES_MAX, 'TOO_MANY')
    .refine((ids) => new Set(ids).size === ids.length, 'DUPLICATE')
    .optional(),
});

export const bookVersionSchema = z.object({ version: z.number().int().min(1) });

/** The PDF file as uploaded; the full book never leaves the team (selling comes in M2). */
export interface BookFile {
  id: string;
  fileName: string;
  sizeBytes: number;
}

export interface BookSummary {
  id: string;
  title: string;
  status: BookStatus;
  gradeLevelId: string;
  subjectId: string;
  coverUrl: string | null;
  pageCount: number | null;
  samplePages: number;
  alsoPrinted: boolean;
  /** A PDF is ready; a book needs one to be published. */
  hasFile: boolean;
  publishedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BookDetail extends BookSummary {
  description: string | null;
  file: BookFile | null;
  /** The sample pages cut from the file, when there are any. */
  sample: BookFile | null;
  /** An upload in progress, so a page opened meanwhile knows. */
  uploading: boolean;
  courses: { id: string; title: string }[];
}

// ---- Reading (M2.4b) ----

/** A book as its reader opens it; pages are asked for one at a time. */
export interface BookReading {
  book: { id: string; title: string };
  teacher: { slug: string; name: string };
  /** The file being read: sent back with each page, so a replaced file is noticed. */
  file: string;
  /** Each page's width and height, in order. */
  pages: [number, number][];
  /** The page to open at: where the student stopped, else 1. */
  page: number;
  /** On the teacher's team: the place is not remembered. */
  preview: boolean;
}

export const readingPositionSchema = z.object({ page: z.number().int().min(1).max(100_000) });
