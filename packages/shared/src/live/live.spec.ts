import { describe, expect, it } from 'vitest';
import { LIVE_LIMITS, liveOpensAt, liveSettingsSchema, liveState } from './live.schemas.js';

const at = (time: string) => new Date(`2027-01-10T${time}:00Z`);
const times = { startsAt: at('16:00'), durationMinutes: 60, openedAt: null, endedAt: null };

describe('live class rules', () => {
  it('goes from scheduled to missed when nobody opens it', () => {
    expect(liveState({ ...times, startsAt: null }, at('16:00'))).toBe('NOT_SET');
    expect(liveState(times, at('10:00'))).toBe('SCHEDULED');
    expect(liveState(times, at('16:59'))).toBe('SCHEDULED');
    expect(liveState(times, at('17:00'))).toBe('MISSED');
  });

  it('is live from its opening until it ends, also past its length', () => {
    const open = { ...times, openedAt: at('15:55') };
    expect(liveState(open, at('17:30'))).toBe('LIVE');
    expect(liveState({ ...open, endedAt: at('17:31') }, at('17:32'))).toBe('ENDED');
  });

  it('is over when left open too long', () => {
    const open = { ...times, openedAt: at('10:00') };
    expect(liveState(open, at('15:59'))).toBe('LIVE');
    expect(liveState(open, at('16:00'))).toBe('ENDED');
  });

  it('opens an hour before its time', () => {
    expect(liveOpensAt(at('16:00'))).toEqual(at('15:00'));
  });

  it('bounds the length', () => {
    const settings = { version: 1, title: 'Revision', description: '', startsAt: null };
    const ok = (durationMinutes: number) =>
      liveSettingsSchema.safeParse({ ...settings, durationMinutes }).success;
    expect(ok(LIVE_LIMITS.minMinutes)).toBe(true);
    expect(ok(LIVE_LIMITS.minMinutes - 1)).toBe(false);
    expect(ok(LIVE_LIMITS.maxMinutes + 1)).toBe(false);
    expect(ok(45.5)).toBe(false);
  });
});
