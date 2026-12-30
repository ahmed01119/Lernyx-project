import { currentSession, openWindow, sessionState } from './session-live.js';

const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 0, 3, hour, minute));
const session = (start: number, live: { opened?: Date; ended?: Date } = {}) => ({
  startsAt: at(start),
  endsAt: at(start + 1),
  liveOpenedAt: live.opened ?? null,
  liveEndedAt: live.ended ?? null,
});

describe('a session in the online room', () => {
  it('goes from scheduled to missed when nobody opens it', () => {
    expect(sessionState(session(10), at(9))).toBe('SCHEDULED');
    expect(sessionState(session(10), at(10, 30))).toBe('SCHEDULED');
    expect(sessionState(session(10), at(11))).toBe('MISSED');
  });

  it('may be opened from an hour before until an hour after', () => {
    expect(openWindow(session(10))).toEqual({ from: at(9), until: at(12) });
  });

  it('shows the open session first, even past its end, then the next one', () => {
    const late = session(10, { opened: at(10) });
    const next = session(12);
    expect(currentSession([next, late], at(11, 30))).toBe(late);
    const over = session(10, { opened: at(10), ended: at(11, 40) });
    expect(currentSession([next, over], at(11, 45))).toBe(next);
  });

  it('shows a session ended early until its time is over', () => {
    const over = session(10, { opened: at(10), ended: at(10, 20) });
    expect(currentSession([over, session(12)], at(10, 30))).toBe(over);
    expect(currentSession([], at(10))).toBeUndefined();
  });
});
