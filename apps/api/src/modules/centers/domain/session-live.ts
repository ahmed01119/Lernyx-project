import { GROUP_LIVE_LIMITS, liveOpensAt, liveState, type LiveState } from '@edu/shared';

/** A session's times, as `group_sessions` keeps them. */
export interface SessionTimes {
  startsAt: Date;
  endsAt: Date;
  liveOpenedAt: Date | null;
  liveEndedAt: Date | null;
}

export const sessionMinutes = (s: SessionTimes): number =>
  Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);

/** The state of a session's online room, worked out like a live class's (M7.4). */
export function sessionState(s: SessionTimes, now: Date = new Date()): LiveState {
  return liveState(
    {
      startsAt: s.startsAt,
      durationMinutes: sessionMinutes(s),
      openedAt: s.liveOpenedAt,
      endedAt: s.liveEndedAt,
    },
    now,
  );
}

/** From when until when a session may be opened online. */
export function openWindow(s: SessionTimes): { from: Date; until: Date } {
  return {
    from: liveOpensAt(s.startsAt),
    until: new Date(s.endsAt.getTime() + GROUP_LIVE_LIMITS.openAfterMinutes * 60_000),
  };
}

/** What a student is shown of a group: the session open now, or the first not over. */
export function currentSession<T extends SessionTimes>(sessions: T[], now: Date): T | undefined {
  const open = sessions.filter((s) => sessionState(s, now) === 'LIVE');
  if (open.length) {
    return open.reduce((a, b) => (b.liveOpenedAt! > a.liveOpenedAt! ? b : a));
  }
  return sessions
    .filter((s) => s.endsAt > now)
    .reduce<T | undefined>((a, b) => (!a || b.startsAt < a.startsAt ? b : a), undefined);
}
