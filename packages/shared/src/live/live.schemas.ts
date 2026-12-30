import { z } from 'zod';
import type { LessonOutline } from '../content/content.schemas.js';

// Live classes (M7.1, D108). A live class is an item of a course outline, like an exam: it shares
// the unit order, release rules and free preview. The teacher opens it at its time in the
// platform's own meeting room; students of the course join and listen, and speak when let.

export const LIVE_LIMITS = {
  minMinutes: 10,
  maxMinutes: 300,
  defaultMinutes: 60,
  description: 5000,
  /** The teacher may open a class this long before its time, not earlier. */
  openBeforeMinutes: 60,
  /** A class left open is over this long after its last opening. */
  maxOpenHours: 6,
  /** With no host in the room for this long, the class ends by itself (M7.2). */
  hostAwayMinutes: 30,
  /** Students are reminded this long before (M7.2). */
  remindMinutes: 30,
  /** How far ahead a class may be set. */
  maxDaysAhead: 365,
} as const;

/**
 * NOT_SET: no time yet, so students do not see it. MISSED: its time passed and it was never
 * opened (it may still be opened late, or given a new time).
 */
export const LIVE_STATES = ['NOT_SET', 'SCHEDULED', 'LIVE', 'ENDED', 'MISSED'] as const;
export type LiveState = (typeof LIVE_STATES)[number];

/** Everything about a class. `version` is the one the client last read. */
export const liveSettingsSchema = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(2, 'TOO_SHORT').max(120, 'TOO_LONG'),
  description: z.string().trim().max(LIVE_LIMITS.description, 'TOO_LONG'),
  /** Null: no time yet. Fixed once the class was opened. */
  startsAt: z.iso.datetime({ offset: true, error: 'INVALID' }).nullable(),
  durationMinutes: z
    .number('INVALID')
    .int('INVALID')
    .min(LIVE_LIMITS.minMinutes, 'INVALID')
    .max(LIVE_LIMITS.maxMinutes, 'INVALID'),
});

/** The teacher lets a student speak, or stops them. Either way their raised hand goes down. */
export const liveMicSchema = z.object({ allowed: z.boolean() });

export const liveHandSchema = z.object({ up: z.boolean() });

/** What people in the room carry, set by the server only: `role`, and `hand` ("1" when raised). */
export const LIVE_HOST_ROLE = 'host';

// ---- Responses ----

/** What the course outline shows of a class. */
export interface LiveOutlineInfo {
  startsAt: string | null;
  durationMinutes: number;
  state: LiveState;
}

/** The teacher's class. Its id is the outline item's id. */
export interface LiveDetail {
  id: string;
  courseId: string;
  courseTitle: string;
  unitTitle: string;
  /** The outline item: title, release rules and free preview (edited like a lesson's). */
  item: LessonOutline;
  description: string;
  startsAt: string | null;
  durationMinutes: number;
  state: LiveState;
  /** The first opening; null while never opened. */
  startedAt: string | null;
  endedAt: string | null;
  /** When the teacher may open it; null without a time. */
  opensAt: string | null;
  /** The time is fixed: the class was opened. */
  timeLocked: boolean;
  version: number;
  /** The platform's meeting room is set up. */
  ready: boolean;
}

/** A class as its student sees it. */
export interface StudentLive {
  id: string;
  title: string;
  description: string;
  unitTitle: string;
  course: { id: string; title: string };
  teacher: { slug: string; name: string };
  startsAt: string | null;
  durationMinutes: number;
  state: LiveState;
  endedAt: string | null;
  /** Part of the course, and the student does not hold it. */
  locked: boolean;
  /** The teacher's team, seeing it as students do. */
  preview: boolean;
  canJoin: boolean;
  /** The server's clock, for the countdown. */
  now: string;
}

/** A seat in the room, for one person and a short time. */
export interface LiveTicket {
  /** `wss://` address of the meeting server. */
  url: string;
  token: string;
}

/** One student in a class's attendance (M7.2). */
export interface LiveAttendee {
  id: string;
  name: string;
  /** Time spent in the room, all visits together; 0 for a student who never came. */
  minutes: number;
  firstJoinedAt: string | null;
  /** Last seen in the room. */
  lastSeenAt: string | null;
  /** In the room now, as of the last look a minute ago or less. */
  inRoom: boolean;
  /** Holds the course now; false for a visitor of a free class or one whose access ended. */
  holds: boolean;
}

/**
 * Who came to a class, most time first, then the course's students who did not. The room is looked
 * at every minute, so a visit shorter than that may be missed.
 */
export interface LiveAttendance {
  startedAt: string | null;
  endedAt: string | null;
  present: LiveAttendee[];
  absent: LiveAttendee[];
}

// ---- Rules shared by the API and the apps ----

export interface LiveTimes {
  startsAt: Date | null;
  durationMinutes: number;
  /** The last opening. */
  openedAt: Date | null;
  endedAt: Date | null;
}

export function liveState(live: LiveTimes, now: Date = new Date()): LiveState {
  if (live.openedAt) {
    if (live.endedAt) return 'ENDED';
    const until = live.openedAt.getTime() + LIVE_LIMITS.maxOpenHours * 3_600_000;
    return now.getTime() < until ? 'LIVE' : 'ENDED';
  }
  if (!live.startsAt) return 'NOT_SET';
  const end = live.startsAt.getTime() + live.durationMinutes * 60_000;
  return now.getTime() < end ? 'SCHEDULED' : 'MISSED';
}

/** When the teacher may open the class. */
export function liveOpensAt(startsAt: Date): Date {
  return new Date(startsAt.getTime() - LIVE_LIMITS.openBeforeMinutes * 60_000);
}
