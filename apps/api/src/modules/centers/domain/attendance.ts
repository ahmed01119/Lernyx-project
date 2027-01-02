import {
  ATTENDANCE_LIMITS,
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  type RollCounts,
  type RollState,
} from '@edu/shared';

/** A session's times, as `group_sessions` keeps them. */
export interface SessionSpan {
  startsAt: Date;
  endsAt: Date;
}

const MINUTE = 60_000;

/** From when a session's attendance may be taken. */
export const rollOpensAt = (s: SessionSpan): Date =>
  new Date(s.startsAt.getTime() - ATTENDANCE_LIMITS.opensBeforeMinutes * MINUTE);

/** Until when `centers.attendance.mark` may mark; later needs `centers.attendance.edit`. */
export const rollLocksAt = (s: SessionSpan): Date =>
  new Date(s.endsAt.getTime() + ATTENDANCE_LIMITS.markHoursAfter * 60 * MINUTE);

export function rollState(s: SessionSpan, now: Date): RollState {
  if (now < rollOpensAt(s)) return 'SOON';
  return now < s.endsAt ? 'OPEN' : 'OVER';
}

/** Whether a mark may be made now: too early, allowed, or past the time without `.edit`. */
export function markWindow(
  s: SessionSpan,
  now: Date,
  mayEdit: boolean,
): 'NOT_OPEN' | 'OK' | 'LOCKED' {
  if (now < rollOpensAt(s)) return 'NOT_OPEN';
  if (now > rollLocksAt(s) && !mayEdit) return 'LOCKED';
  return 'OK';
}

/** Coming in at `at`: late once the first minutes have passed. */
export function arrivalStatus(s: SessionSpan, at: Date): 'PRESENT' | 'LATE' {
  return at.getTime() > s.startsAt.getTime() + ATTENDANCE_LIMITS.lateAfterMinutes * MINUTE
    ? 'LATE'
    : 'PRESENT';
}

export function countMarks(statuses: (AttendanceStatus | null)[]): RollCounts {
  const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, 0])) as RollCounts;
  counts.unmarked = 0;
  for (const status of statuses) {
    if (status) counts[status] += 1;
    else counts.unmarked += 1;
  }
  return counts;
}
