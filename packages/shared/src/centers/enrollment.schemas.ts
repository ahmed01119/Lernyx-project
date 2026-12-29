import { z } from 'zod';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import type { LocalizedName } from '../public-page/public-page.schemas.js';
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
  fullName: string;
  /** E.164. */
  phone: string;
  /** The student has an account on the platform linked to this record. */
  hasAccount: boolean;
  startedAt: string;
}

export interface GroupStudents {
  capacity: number;
  students: EnrolledStudent[];
  /** Places held for students offered one from the waitlist (M5.5b). */
  held: number;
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
  startedAt: string;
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
