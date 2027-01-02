import { z } from 'zod';
import type { GroupMode } from './group.schemas.js';

// Attendance at a center's sessions (M5.6a, D127).

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** How a mark was made: by hand, by number or card, from the online room, or by the worker. */
export const ATTENDANCE_METHODS = ['HAND', 'NUMBER', 'CARD', 'ONLINE', 'AUTO'] as const;
export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];

export const ATTENDANCE_LIMITS = {
  /** Coming in later than this after the start counts as late. */
  lateAfterMinutes: 15,
  /** Attendance opens this long before a session starts. */
  opensBeforeMinutes: 60,
  /** `centers.attendance.mark` may mark until this long after the end; later needs `.edit`. */
  markHoursAfter: 24,
  /** The worker closes a session's attendance this long after its end. */
  closeAfterMinutes: 60,
  /** Sessions older than this are not closed any more. */
  closeWithinDays: 7,
} as const;

/** A center's student numbers start here (C5: each center numbers its own students). */
export const STUDENT_NUMBER_FROM = 1001;
/** What a card's QR holds: no 0, O, 1, I or L, which are mixed up when typed. */
export const CARD_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CARD_CODE_LENGTH = 8;

/** The state of a session for its attendance. */
export type RollState = 'SOON' | 'OPEN' | 'OVER';

export const markAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES, 'INVALID'),
});
export type MarkAttendanceInput = z.input<typeof markAttendanceSchema>;

/** The desk types a student's number, or scans the card's code. */
export const checkInSchema = z.object({
  code: z
    .string('REQUIRED')
    .trim()
    .toUpperCase()
    .min(1, 'REQUIRED')
    .max(20, 'INVALID')
    .regex(/^[0-9A-Z]+$/, 'INVALID'),
});
export type CheckInInput = z.input<typeof checkInSchema>;

/** One student on a session's list. */
export interface RollRow {
  studentId: string;
  number: number;
  name: string;
  /** Registered at the desk and has no account yet. */
  noAccount: boolean;
  /** Has a place in the group now; false once they left it after the session. */
  holds: boolean;
  status: AttendanceStatus | null;
  method: AttendanceMethod | null;
  checkedInAt: string | null;
  /** Who marked it; null for the worker and the online room. */
  markedBy: string | null;
}

export type RollCounts = Record<AttendanceStatus, number> & { unmarked: number };

export interface SessionRoll {
  id: string;
  group: { id: string; name: string; mode: GroupMode };
  teacherName: string;
  room: { id: string; name: string } | null;
  startsAt: string;
  endsAt: string;
  state: RollState;
  /** From when attendance may be taken. */
  opensAt: string;
  /** Given in the online room (M7.4): its visits become marks when attendance closes. */
  online: boolean;
  /** The member may mark now. */
  canMark: boolean;
  closedAt: string | null;
  rows: RollRow[];
  counts: RollCounts;
}

export interface CheckInResult {
  row: RollRow;
  /** Was already marked as come: nothing changed. */
  already: boolean;
}

/** A past session on the group's page, with its attendance in numbers. */
export interface PastSession {
  id: string;
  startsAt: string;
  /** Given in the online room. */
  online: boolean;
  /** Any mark at all: a session whose attendance was never taken shows so. */
  taken: boolean;
  came: number;
  absent: number;
}

/** A student's card: the number the desk types, and the code its QR holds. */
export interface StudentCard {
  studentId: string;
  number: number;
  code: string;
  name: string;
}

export interface CardSheet {
  center: string;
  /** The group the sheet was printed for, if any. */
  group: string | null;
  cards: StudentCard[];
}

/** The student's own card in one center, shown on their phone. */
export interface MyCenterCard {
  center: { slug: string; name: string };
  number: number;
  code: string;
  name: string;
}

export interface MyCards {
  cards: MyCenterCard[];
}
