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

// ---- The door and rates (M5.6b) ----

/** Sessions that came and that counted: "excused" and sessions never taken do not count. */
export interface AttendanceRate {
  came: number;
  counted: number;
}

/** A rate as a whole percent; null before any session counted. */
export const ratePercent = (r: AttendanceRate | null | undefined): number | null =>
  r && r.counted > 0 ? Math.round((r.came / r.counted) * 100) : null;

/** A session of the branch at the door now: from an hour before its start until its end. */
export interface DoorSession {
  id: string;
  group: { id: string; name: string };
  room: { id: string; name: string } | null;
  startsAt: string;
  endsAt: string;
  expected: number;
  came: number;
}

export interface BranchDoor {
  branch: { id: string; name: string };
  sessions: DoorSession[];
}

/** What the door answers a number or a card with. */
export interface DoorResult {
  already: boolean;
  status: 'PRESENT' | 'LATE';
  student: { id: string; name: string; number: number };
  session: DoorSession;
  /** What the student still owes at the center (M5.8): a note, never a refusal. Null for members
   * who do not see payments. */
  owedPiasters: number | null;
}

/** The student's own attendance in one of their groups. */
export interface MyGroupAttendance {
  rate: AttendanceRate;
  /** The last sessions marked, latest first. */
  recent: { startsAt: string; status: AttendanceStatus }[];
}

/** Sessions shown in "My groups" with their marks. */
export const MY_RECENT_MARKS = 5;

/**
 * One student's attendance in one center group (M5.6c), for their parent's pages: the rate and
 * the marks of a week, or of the year with the latest marks, latest first.
 */
export interface GroupAttendance {
  center: { slug: string; name: string };
  group: { id: string; name: string };
  rate: AttendanceRate;
  marks: { startsAt: string; status: AttendanceStatus }[];
}

/** A student's marks in a course's groups (M5.6c), for the course's performance facts. */
export interface GroupAttendanceFacts {
  /** Sessions counted (excused ones left out), and how they came. */
  held: number;
  attended: number;
  late: number;
  absent: number;
}
