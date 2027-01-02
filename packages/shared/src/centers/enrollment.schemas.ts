import { z } from 'zod';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import type { LocalizedName } from '../public-page/public-page.schemas.js';
import type { AttendanceRate, MyGroupAttendance } from './attendance.schemas.js';
import type { GroupMode } from './group.schemas.js';

// A center's students and their places in groups (M5.5a, D103).

const phone = z
  .string('INVALID_PHONE')
  .trim()
  .max(30, 'INVALID_PHONE')
  .transform((v, ctx) => {
    const e164 = normalizeEgyptianMobile(v);
    if (!e164) ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
    return e164 ?? '';
  });

/** Who the desk is about to register, by phone, before a name is typed. */
export const studentLookupSchema = z.object({ phone });

/**
 * A place in a group for a student, by phone. The name is needed only for a phone the center and
 * the platform do not know yet; otherwise the known name is kept.
 */
export const enrollSchema = z.object({
  phone,
  fullName: z
    .string('INVALID')
    .trim()
    .max(80, 'TOO_LONG')
    .optional()
    .transform((v) => v || undefined),
});
export type EnrollInput = z.input<typeof enrollSchema>;

/** What the platform knows about a phone, for the desk. */
export interface StudentLookup {
  /** The center's record, an account on the platform, or nothing yet. */
  found: 'RECORD' | 'ACCOUNT' | null;
  fullName: string | null;
  hasAccount: boolean;
}

export interface EnrolledStudent {
  enrollmentId: string;
  studentId: string;
  /** The center's number for the student (M5.6a). */
  number: number;
  fullName: string;
  /** E.164. */
  phone: string;
  /** The student has an account on the platform linked to this record. */
  hasAccount: boolean;
  startedAt: string;
  /** Their attendance in this group (M5.6b); null before any session counted. */
  attendance: AttendanceRate | null;
  /** Still owed in this group (M5.8); null for members who do not see payments. */
  owedPiasters: number | null;
}

export interface GroupStudents {
  capacity: number;
  students: EnrolledStudent[];
  /** Places held for students offered one from the waitlist (M5.5b). */
  held: number;
  /** Students whose place ended, newest first (M5.5c). */
  former: FormerStudent[];
}

// Transfers and withdrawals (M5.5c, D105).

/** Why the desk ends a place; a transfer records `TRANSFER` itself. */
export const WITHDRAW_REASONS = ['SCHEDULE', 'MONEY', 'MOVED_AWAY', 'OTHER'] as const;
export type WithdrawReason = (typeof WITHDRAW_REASONS)[number];
export type EnrollmentEndReason = WithdrawReason | 'TRANSFER';
/** Former students listed on a group's page. */
export const FORMER_STUDENTS_SHOWN = 50;

export const withdrawSchema = z.object({
  reason: z.enum(WITHDRAW_REASONS, 'REQUIRED'),
  note: z
    .string('INVALID')
    .trim()
    .max(200, 'TOO_LONG')
    .optional()
    .transform((v) => v || undefined),
});
export type WithdrawInput = z.input<typeof withdrawSchema>;

export const transferSchema = z.object({ toGroupId: z.uuid('REQUIRED') });
export type TransferInput = z.input<typeof transferSchema>;

export interface FormerStudent {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  phone: string;
  startedAt: string;
  endedAt: string;
  reason: EnrollmentEndReason;
  note: string | null;
  /** The group a transferred student went to. */
  movedTo: { id: string; name: string } | null;
}

/** A group a student can be moved to, for the desk's choice. */
export interface TransferTarget {
  id: string;
  name: string;
  subject: LocalizedName;
  grade: LocalizedName;
  teacherName: string;
  /** Same subject and grade as the group the student leaves; others come with a warning. */
  sameTrack: boolean;
  /** Places left (capacity minus students and held offers); 0 means full. */
  free: number;
  slots: { weekday: number; startMinute: number; durationMinutes: number }[];
}

/** Another group of the student that meets at an overlapping weekly time: a warning. */
export interface StudentClash {
  groupId: string;
  groupName: string;
}

export interface EnrollResult extends GroupStudents {
  clashes: StudentClash[];
}

/** A group the signed-in student is in, across centers (M5.5a). */
export interface MyGroup {
  enrollmentId: string;
  center: { name: string; slug: string };
  group: { id: string; name: string; mode: GroupMode };
  subject: LocalizedName;
  grade: LocalizedName;
  teacherName: string;
  branch: {
    name: string;
    area: string | null;
    address: string | null;
    phone: string | null;
    mapUrl: string | null;
  };
  slots: { weekday: number; startMinute: number; durationMinutes: number }[];
  nextSessionAt: string | null;
  /** A session is open in the online room now (M7.4). */
  liveNow: boolean;
  startedAt: string;
  /** Their attendance in the group (M5.6b); null before any session was marked. */
  attendance: MyGroupAttendance | null;
  /** Sessions to come that were cancelled, with their make-up if one was set (M5.7). */
  cancelled: { startsAt: string; makeupAt: string | null }[];
  /** The next session is a make-up or an added one (M5.7). */
  nextKind: 'REGULAR' | 'MAKEUP' | 'EXTRA' | null;
}

// ---- Waitlist (M5.5b, D104) ----

/** How long a freed place is held for the first one waiting. */
export const WAITLIST_OFFER_HOURS = 24;

export interface WaitlistEntry {
  id: string;
  studentId: string;
  fullName: string;
  /** E.164. */
  phone: string;
  hasAccount: boolean;
  status: 'WAITING' | 'OFFERED';
  /** Among those still waiting, from 1; null while a place is offered. */
  position: number | null;
  /** Until when an offered place is held. */
  offerExpiresAt: string | null;
  createdAt: string;
}

export interface GroupWaitlist {
  entries: WaitlistEntry[];
}

/** A place offered to the signed-in student, to accept or decline before it ends. */
export interface MyOffer {
  id: string;
  center: { name: string; slug: string };
  group: { id: string; name: string; mode: GroupMode };
  subject: LocalizedName;
  grade: LocalizedName;
  teacherName: string;
  slots: { weekday: number; startMinute: number; durationMinutes: number }[];
  expiresAt: string;
}
