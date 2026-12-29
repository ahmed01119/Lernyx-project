import { z } from 'zod';
import type { MyResult } from '../assessment/results.schemas.js';
import { normalizeCode } from '../commerce/codes.schemas.js';
import type { ComingUpItem } from '../reports/coming-up.schemas.js';

// Parents (M6.1, D103). A student makes a short code and gives it to a parent; the parent types it
// in and sees that student's studying, read only. Either side ends it at any time.

export const FAMILY_LIMITS = {
  /** Characters in a parent code, from CODE_ALPHABET, shown as `ABCD-EFGH`. */
  codeLength: 8,
  /** Hours a code works; it works once. */
  codeHours: 48,
  /** Parents one student may have at a time. */
  parents: 4,
  /** Students one parent may follow at a time. */
  children: 10,
  /** Wrong codes an account may try before waiting. */
  tries: 5,
  triesWindowMinutes: 15,
} as const;

/** A parent code as typed; it reaches the handler normalized. */
export const parentCodeSchema = z.object({
  code: z
    .string()
    .max(64, 'INVALID_PARENT_CODE')
    .transform((value, ctx) => {
      const plain = normalizeCode(value, FAMILY_LIMITS.codeLength);
      if (plain) return plain;
      ctx.addIssue({ code: 'custom', message: value.trim() ? 'INVALID_PARENT_CODE' : 'REQUIRED' });
      return z.NEVER;
    }),
});

/** A code just made. Only its hash is kept, so this is the one time it is shown. */
export interface ParentCode {
  code: string;
  expiresAt: string;
}

export interface FamilyPerson {
  /** The person's user id. */
  id: string;
  name: string;
  since: string;
}

/** The student's side: who follows them, and until when an unused code works. */
export interface MyParents {
  parents: FamilyPerson[];
  codeExpiresAt: string | null;
}

/** One course or book the child holds now. Lesson figures are null for a book. */
export interface ChildHolding {
  kind: 'COURSE' | 'BOOK';
  id: string;
  title: string;
  /** Last day of access; null for no end. */
  endsOn: string | null;
  /** Lessons out now with a ready video or file, and those the child finished. */
  lessons: number | null;
  finished: number | null;
  lastWatchedAt: string | null;
}

/** A mark as the child sees it, without the way into the attempt. */
export type ChildMark = Omit<MyResult, 'bestAttemptId'>;

/**
 * What a parent sees of one child. Help requests, payments and the team's notes and alerts are
 * not part of it.
 */
export interface ChildPage {
  child: FamilyPerson;
  teachers: { slug: string; name: string; holdings: ChildHolding[] }[];
  comingUp: ComingUpItem[];
  marks: ChildMark[];
}
