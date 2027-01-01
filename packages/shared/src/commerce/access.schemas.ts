import { z } from 'zod';
import { identifierSchema } from '../auth/identifier.js';
import type { AccessTerms } from './pricing.schemas.js';

// Access grants (M2.1b, D38, D81): the one record of who may open which course or book, and until
// when. Every way of paying ends in a grant; in M2.1b the team adds them by hand (cash at a centre,
// a transfer checked outside the platform). Codes (M2.2) and receipts (M2.3) add the same grants.

export const ACCESS_SOURCES = ['MANUAL', 'CODE', 'RECEIPT'] as const;
export type AccessSource = (typeof ACCESS_SOURCES)[number];

/** Longest note a teacher may keep on a grant ("paid cash at the centre"). */
export const ACCESS_NOTE_MAX = 200;
/** Grants listed on the students page at once (newest first). */
export const ACCESS_LIST_MAX = 500;

const id = z.uuid('INVALID');
/** The last day of access on Egypt's calendar; null means it never ends. */
const endsOn = z.iso.date('INVALID').nullable();

export const accessTargetSchema = z.object({
  kind: z.enum(['COURSE', 'BOOK'], 'INVALID'),
  id,
});
export type AccessTarget = z.infer<typeof accessTargetSchema>;

/** What a student can pay for: a course, a book, or a bundle of them (M8.2). */
export const saleTargetSchema = z.object({
  kind: z.enum(['COURSE', 'BOOK', 'BUNDLE'], 'INVALID'),
  id,
});
export type SaleTarget = z.infer<typeof saleTargetSchema>;

export const grantAccessSchema = z.object({
  /** The student's phone number or email; they need a student account. */
  identifier: identifierSchema,
  target: accessTargetSchema,
  endsOn,
  note: z.string().trim().max(ACCESS_NOTE_MAX, 'TOO_LONG').optional(),
});

export const updateAccessSchema = z.object({
  version: z.number().int().min(1),
  endsOn,
});

export const revokeAccessSchema = z.object({
  version: z.number().int().min(1),
});

/** One grant as the team sees it. */
export interface AccessGrant {
  id: string;
  target: { kind: 'COURSE' | 'BOOK'; id: string; title: string };
  endsOn: string | null;
  /** False once the last day has passed. */
  current: boolean;
  source: AccessSource;
  note: string | null;
  createdAt: string;
  version: number;
}

/** A student and their grants, for the students page. */
export interface StudentAccess {
  student: { id: string; fullName: string; phone: string | null; email: string | null };
  grants: AccessGrant[];
}

/** What a signed-in student holds for one course or book (shown on its page). */
export interface CourseAccess {
  endsOn: string | null;
  /** They read an older edition of the book, and paying again brings the one on show (M9.2). */
  newEdition?: boolean;
}

/** A course or book the team can give, with the access terms of its price (if on sale). */
export interface AccessTargetOption {
  kind: 'COURSE' | 'BOOK';
  id: string;
  title: string;
  access: AccessTerms | null;
}
