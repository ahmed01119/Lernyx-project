import { z } from 'zod';
import type { MyResult } from '../assessment/results.schemas.js';
import type { GroupAttendance } from '../centers/attendance.schemas.js';
import { normalizeCode } from '../commerce/codes.schemas.js';
import type { ComingUpItem } from '../reports/coming-up.schemas.js';

// Parents (M6.1, D107). A student makes a short code and gives it to a parent; the parent types it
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
  /** Each center group's attendance this year with the latest marks (M5.6c). */
  attendance: GroupAttendance[];
}

/** The weekly summary on WhatsApp (M6.3), as the parent set it. */
export interface WeekMessageSettings {
  /** False while Lernova cannot send it yet. */
  available: boolean;
  /** The account's confirmed phone, where it goes; null when there is none. */
  phone: string | null;
  on: boolean;
}

export const weekMessageSettingsSchema = z.object({ on: z.boolean('INVALID') });

/** An exam that closed, or an assignment that was due, with nothing sent. */
export interface MissedItem {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  course: { id: string; title: string };
  teacher: { slug: string; name: string };
  at: string;
}

/**
 * A child's week, Saturday to Friday (M6.2). Attendance at a center's groups is not part of it
 * until it is recorded (M5.6).
 */
export interface ChildWeek {
  child: FamilyPerson;
  /** First and last day (YYYY-MM-DD). */
  from: string;
  to: string;
  /** Starts of the weeks beside it; null past either end. */
  previous: string | null;
  next: string | null;
  /** Teachers whose lessons the child watched or finished in the week. */
  teachers: { slug: string; name: string; watchedMinutes: number; lessonsFinished: number }[];
  /** Exams and assignments sent in the week. */
  marks: ChildMark[];
  missed: MissedItem[];
  /** Center groups with sessions marked in the week (M5.6c). */
  attendance: GroupAttendance[];
}
