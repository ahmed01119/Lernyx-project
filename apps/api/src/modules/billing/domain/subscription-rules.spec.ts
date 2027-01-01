import {
  addMonths,
  allowsWrites,
  currentOf,
  nextOf,
  startOfNewSubscription,
  stateOf,
  usageLevel,
} from './subscription-rules.js';

const at = (iso: string) => new Date(iso);
const sub = (
  startsAt: string,
  endsAt: string,
  isTrial = false,
  canceledAt: string | null = null,
) => ({
  isTrial,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
  graceDays: 7,
  canceledAt: canceledAt ? at(canceledAt) : null,
});

describe('subscription state', () => {
  const trial = sub('2026-01-01T00:00:00Z', '2026-04-01T00:00:00Z', true);

  it('follows the dates: trial, grace for 7 days, then expired', () => {
    expect(stateOf(trial, at('2026-03-31T23:59:00Z'))).toBe('TRIAL');
    expect(stateOf(trial, at('2026-04-05T00:00:00Z'))).toBe('GRACE');
    expect(stateOf(trial, at('2026-04-08T00:00:00Z'))).toBe('EXPIRED');
    expect(stateOf(undefined, at('2026-04-08T00:00:00Z'))).toBe('NONE');
    expect(allowsWrites('GRACE')).toBe(true);
    expect(allowsWrites('EXPIRED')).toBe(false);
  });

  it('picks the latest started subscription and the next scheduled one', () => {
    const paid = sub('2026-02-01T00:00:00Z', '2026-05-01T00:00:00Z');
    const renewal = sub('2026-05-01T00:00:00Z', '2026-06-01T00:00:00Z');
    const canceled = sub(
      '2026-01-15T00:00:00Z',
      '2026-09-01T00:00:00Z',
      false,
      '2026-01-20T00:00:00Z',
    );
    const now = at('2026-03-01T00:00:00Z');
    expect(currentOf([trial, paid, renewal, canceled], now)).toBe(paid);
    expect(nextOf([trial, paid, renewal, canceled], now)).toBe(renewal);
  });
});

describe('start of a new subscription', () => {
  const now = at('2026-03-01T00:00:00Z');
  const small = {
    maxStudents: 100,
    maxStorageGb: 10,
    maxAssistants: 1,
    ownPlatform: false,
    maxBranches: 0,
    maxTeachers: 0,
  };
  const big = { ...small, maxStudents: 500, maxStorageGb: 50, maxAssistants: 3 };
  const end = at('2026-05-01T00:00:00Z');

  it('starts an upgrade at once', () => {
    expect(startOfNewSubscription(now, 'ACTIVE', small, big, end)).toEqual({
      startsAt: now,
      upgrade: true,
    });
  });

  it('starts a renewal or downgrade when the paid time ends', () => {
    expect(startOfNewSubscription(now, 'ACTIVE', small, small, end)).toEqual({
      startsAt: end,
      upgrade: false,
    });
    expect(startOfNewSubscription(now, 'ACTIVE', big, small, end)).toEqual({
      startsAt: end,
      upgrade: false,
    });
  });

  it('treats more branches as an upgrade for a center', () => {
    const one = { ...small, maxBranches: 1 };
    const three = { ...small, maxBranches: 3 };
    expect(startOfNewSubscription(now, 'ACTIVE', one, three, end).upgrade).toBe(true);
    expect(startOfNewSubscription(now, 'ACTIVE', three, one, end).upgrade).toBe(false);
  });

  it('treats more teachers as an upgrade for a center', () => {
    const two = { ...small, maxTeachers: 2 };
    const five = { ...small, maxTeachers: 5 };
    expect(startOfNewSubscription(now, 'ACTIVE', two, five, end).upgrade).toBe(true);
    expect(startOfNewSubscription(now, 'ACTIVE', five, two, end).upgrade).toBe(false);
  });

  it('starts at once when nothing is running', () => {
    expect(startOfNewSubscription(now, 'EXPIRED', small, small, end).startsAt).toBe(now);
    expect(startOfNewSubscription(now, 'GRACE', big, small, end).startsAt).toBe(now);
  });
});

describe('helpers', () => {
  it('adds calendar months and clamps month ends', () => {
    expect(addMonths(at('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonths(at('2026-11-15T00:00:00Z'), 3).toISOString()).toBe('2027-02-15T00:00:00.000Z');
  });

  it('warns at 80% and blocks at 100%', () => {
    expect(usageLevel(79, 100)).toBe('OK');
    expect(usageLevel(80, 100)).toBe('NEAR_LIMIT');
    expect(usageLevel(100, 100)).toBe('AT_LIMIT');
    expect(usageLevel(0, 0)).toBe('AT_LIMIT');
  });
});
