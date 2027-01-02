import { z } from 'zod';
import type { AttendanceRate, PastSession } from './attendance.schemas.js';

// Contracts of a center's groups and their weekly timetable (M5.3, D98). A group is taught by
// one of the center's teachers in a branch; its weekly slots make its sessions, in Cairo time.

export const GROUP_MODES = ['IN_PERSON', 'ONLINE', 'BOTH'] as const;
export type GroupMode = (typeof GROUP_MODES)[number];

export const GROUP_PAYMENTS = ['MONTHLY', 'PER_SESSION', 'FREE_WITH_COURSE'] as const;
export type GroupPayment = (typeof GROUP_PAYMENTS)[number];

export const GROUP_LIMITS = {
  slotsPerGroup: 14,
  minMinutes: 30,
  maxMinutes: 300,
  maxCapacity: 500,
  /** 100,000 EGP. */
  maxPricePiasters: 10_000_000,
  /** Sessions shown on a group's page. */
  upcoming: 8,
  /** Past sessions shown with their attendance (M5.6a). */
  recent: 8,
} as const;

/** Days as JavaScript and PostgreSQL count them: 0 is Sunday. The week starts on Saturday. */
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5] as const;

const id = z.uuid('INVALID');

export const groupSchema = z
  .object({
    name: z.string().trim().min(2, 'TOO_SHORT').max(80, 'TOO_LONG'),
    teacherUserId: id,
    subjectId: id,
    gradeLevelId: id,
    branchId: id,
    /** The usual room; each slot may use another room of the same branch. None when online. */
    roomId: id.nullish(),
    capacity: z.number().int('INVALID').min(1, 'INVALID').max(GROUP_LIMITS.maxCapacity, 'INVALID'),
    mode: z.enum(GROUP_MODES, 'INVALID'),
    paymentType: z.enum(GROUP_PAYMENTS, 'INVALID'),
    pricePiasters: z
      .number()
      .int('INVALID')
      .min(1, 'INVALID')
      .max(GROUP_LIMITS.maxPricePiasters, 'INVALID')
      .nullish(),
    courseId: id.nullish(),
    /** Shown on the center's public page (M5.4a). */
    listed: z.boolean('INVALID').default(true),
  })
  .superRefine((g, ctx) => {
    if (g.mode !== 'ONLINE' && !g.roomId) {
      ctx.addIssue({ code: 'custom', path: ['roomId'], message: 'REQUIRED' });
    }
    if (g.paymentType === 'FREE_WITH_COURSE' ? !g.courseId : !g.pricePiasters) {
      ctx.addIssue({
        code: 'custom',
        path: [g.paymentType === 'FREE_WITH_COURSE' ? 'courseId' : 'pricePiasters'],
        message: 'REQUIRED',
      });
    }
  })
  .transform((g) => ({
    ...g,
    roomId: g.mode === 'ONLINE' ? null : (g.roomId ?? null),
    pricePiasters: g.paymentType === 'FREE_WITH_COURSE' ? null : (g.pricePiasters ?? null),
    courseId: g.paymentType === 'FREE_WITH_COURSE' ? (g.courseId ?? null) : null,
  }));
export type GroupRequest = z.input<typeof groupSchema>;

export const groupSlotSchema = z.object({
  weekday: z.number().int('INVALID').min(0, 'INVALID').max(6, 'INVALID'),
  /** Minutes after midnight, Cairo time, on a 5-minute step. */
  startMinute: z
    .number()
    .int('INVALID')
    .min(0, 'INVALID')
    .max(1435, 'INVALID')
    .refine((m) => m % 5 === 0, 'INVALID'),
  durationMinutes: z
    .number()
    .int('INVALID')
    .min(GROUP_LIMITS.minMinutes, 'INVALID')
    .max(GROUP_LIMITS.maxMinutes, 'INVALID'),
  /** Defaults to the group's room; ignored for online groups. */
  roomId: id.nullish(),
});
export type GroupSlotRequest = z.input<typeof groupSlotSchema>;

/** The whole weekly timetable of a group, replacing the one before (future sessions only). */
export const groupSlotsSchema = z
  .object({ slots: z.array(groupSlotSchema).max(GROUP_LIMITS.slotsPerGroup, 'TOO_MANY') })
  .superRefine(({ slots }, ctx) => {
    slots.forEach((s, i) => {
      if (s.startMinute + s.durationMinutes > 24 * 60) {
        ctx.addIssue({
          code: 'custom',
          path: ['slots', i, 'durationMinutes'],
          message: 'TOO_LATE',
        });
      }
      const clash = slots.findIndex(
        (o, j) =>
          j < i &&
          o.weekday === s.weekday &&
          o.startMinute < s.startMinute + s.durationMinutes &&
          s.startMinute < o.startMinute + o.durationMinutes,
      );
      if (clash >= 0) {
        ctx.addIssue({ code: 'custom', path: ['slots', i, 'startMinute'], message: 'OVERLAP' });
      }
    });
  });
export type GroupSlotsRequest = z.input<typeof groupSlotsSchema>;

const optionalId = z.preprocess((v) => (v === '' ? undefined : v), id.optional());

export const groupListQuerySchema = z.object({
  branchId: optionalId,
  teacherUserId: optionalId,
  subjectId: optionalId,
  gradeLevelId: optionalId,
  archived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'INVALID');

export const timetableQuerySchema = z.object({
  /** Any day of the week to show; the week starting on the Saturday before it is returned. */
  week: isoDay.optional(),
  branchId: optionalId,
  roomId: optionalId,
  teacherUserId: optionalId,
  /** The acting member's own teaching only ("my timetable"). */
  mine: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
});

// ---- Responses ----

export interface GroupRoomRef {
  id: string;
  name: string;
  seats: number;
}

export interface GroupSlot {
  id: string;
  weekday: number;
  startMinute: number;
  durationMinutes: number;
  room: GroupRoomRef | null;
}

export interface GroupSummary {
  id: string;
  name: string;
  teacher: { userId: string; fullName: string };
  subjectId: string;
  gradeLevelId: string;
  branch: { id: string; name: string };
  room: GroupRoomRef | null;
  capacity: number;
  /** Students with a place now (M5.5a). */
  enrolledCount: number;
  mode: GroupMode;
  paymentType: GroupPayment;
  pricePiasters: number | null;
  course: { id: string; title: string } | null;
  /** Shown on the center's public page (M5.4a). */
  listed: boolean;
  academicYearId: string;
  archivedAt: string | null;
  slots: GroupSlot[];
  nextSessionAt: string | null;
  /** Attendance of the whole group this year (M5.6b); null before any session counted. */
  attendance: AttendanceRate | null;
}

export interface GroupList {
  groups: GroupSummary[];
}

export interface GroupSession {
  id: string;
  startsAt: string;
  endsAt: string;
  room: { id: string; name: string } | null;
  /** Open in the online room now (M7.4). */
  live: boolean;
  /** Made by the slots, a make-up or an added one (M5.7). */
  kind: SessionKind;
  /** When, by whom and why it was cancelled. */
  cancelled: { at: string; by: string; reason: string | null } | null;
  /** For a cancelled one: the make-up given in its place. */
  makeup: { id: string; startsAt: string } | null;
  /** For a make-up: when the session it replaces was. */
  makeupFor: { startsAt: string } | null;
  /** Students of the group without an account: nobody tells them, the desk calls them. */
  untold?: number;
}

export interface GroupDetail extends GroupSummary {
  /** The session going on, if any, and the next ones. */
  upcoming: GroupSession[];
  /** Past sessions that were given online, latest first (M7.4). */
  recentOnline: { id: string; startsAt: string }[];
  /** Past sessions, latest first, with their attendance (M5.6a). */
  recent: PastSession[];
  /** Sessions still to come until the end of the academic year. */
  remainingSessions: number;
  /** Rooms of this group with fewer seats than its capacity: a warning, not a refusal. */
  seatWarnings: GroupRoomRef[];
}

export interface TimetableEntry {
  sessionId: string;
  groupId: string;
  groupName: string;
  teacher: { userId: string; fullName: string };
  subjectId: string;
  gradeLevelId: string;
  branchId: string;
  room: { id: string; name: string } | null;
  mode: GroupMode;
  startsAt: string;
  endsAt: string;
  /** Made by the slots, a make-up or an added one (M5.7). */
  kind: SessionKind;
  cancelled: boolean;
}

export interface Timetable {
  /** The Saturday the week starts on, as YYYY-MM-DD in Cairo. */
  weekStart: string;
  entries: TimetableEntry[];
}

/** What the group form picks from (M5.3): the center's active teachers and its courses. */
export interface GroupOptions {
  teachers: { userId: string; fullName: string; subjectIds: string[]; gradeLevelIds: string[] }[];
  courses: { id: string; title: string }[];
}

/** Details of SCHEDULE_CONFLICT: what the new time clashes with. */
export interface ScheduleConflict {
  kind: 'ROOM' | 'TEACHER';
  groupName: string;
  startsAt: string;
}

// ---- Cancellations and make-ups (M5.7) ----

export const SESSION_KINDS = ['REGULAR', 'MAKEUP', 'EXTRA'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export const SESSION_CHANGE_LIMITS = {
  reasonMax: 200,
  /** A make-up or an added session is at most this far ahead. */
  aheadDays: 120,
  /** Cancelled sessions shown in "My groups". */
  shownCancelled: 3,
} as const;

const reason = z
  .string('INVALID')
  .trim()
  .max(SESSION_CHANGE_LIMITS.reasonMax, 'TOO_LONG')
  .transform((r) => r || null)
  .nullish();

export const cancelSessionSchema = z.object({ reason });
export type CancelSessionRequest = z.input<typeof cancelSessionSchema>;

const day = z.string('INVALID').regex(/^\d{4}-\d{2}-\d{2}$/, 'INVALID');

/** A make-up in place of a cancelled session, or an added one: a day and time in Cairo. */
export const addSessionSchema = z
  .object({
    date: day,
    startMinute: groupSlotSchema.shape.startMinute,
    durationMinutes: groupSlotSchema.shape.durationMinutes,
    /** The group's room when left out; ignored for online groups. */
    roomId: id.nullish(),
    makeupForId: id.nullish(),
  })
  .refine((s) => s.startMinute + s.durationMinutes <= 24 * 60, {
    path: ['durationMinutes'],
    message: 'TOO_LATE',
  });
export type AddSessionRequest = z.input<typeof addSessionSchema>;

/** Every session of a branch on one day (a holiday, a power cut). */
export const cancelDaySchema = z.object({ date: day, reason });
export type CancelDayRequest = z.input<typeof cancelDaySchema>;
export const cancelDayQuerySchema = z.object({ date: day });

export interface DaySessions {
  date: string;
  /** Those still to come that may be cancelled. */
  sessions: {
    id: string;
    group: { id: string; name: string };
    startsAt: string;
    room: string | null;
  }[];
}
