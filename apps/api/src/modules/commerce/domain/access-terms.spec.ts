import { describe, expect, it } from 'vitest';
import { columnsOf, lastDayAfter, termsOf } from './access-terms.js';

describe('access terms', () => {
  it('turns each kind into columns and back', () => {
    const all = [
      { kind: 'UNTIL_DATE', until: '2027-06-30' },
      { kind: 'DAYS', days: 90 },
      { kind: 'FOREVER' },
    ] as const;
    for (const terms of all) expect(termsOf(columnsOf(terms))).toEqual(terms);
  });

  it('clears the columns a kind does not use', () => {
    expect(columnsOf({ kind: 'FOREVER' })).toEqual({
      accessKind: 'FOREVER',
      accessUntil: null,
      accessDays: null,
    });
  });
});

describe('lastDayAfter', () => {
  const today = '2026-12-21';
  const days = { kind: 'DAYS', days: 30 } as const;
  const until = { kind: 'UNTIL_DATE', until: '2027-06-30' } as const;

  it('starts from today when nothing is held', () => {
    expect(lastDayAfter(days, today)).toBe('2027-01-20');
    expect(lastDayAfter(until, today)).toBe('2027-06-30');
    expect(lastDayAfter({ kind: 'FOREVER' }, today)).toBeNull();
  });

  it('makes held access longer, counting days from its last day', () => {
    expect(lastDayAfter(days, today, { endsOn: '2027-01-10' })).toBe('2027-02-09');
    expect(lastDayAfter(until, today, { endsOn: '2027-01-10' })).toBe('2027-06-30');
    expect(lastDayAfter({ kind: 'FOREVER' }, today, { endsOn: '2027-01-10' })).toBeNull();
  });

  it('adds nothing past what is held, or when the day has passed', () => {
    expect(lastDayAfter(until, today, { endsOn: '2027-06-30' })).toBeUndefined();
    expect(lastDayAfter(days, today, { endsOn: null })).toBeUndefined();
    expect(lastDayAfter({ kind: 'UNTIL_DATE', until: '2026-12-20' }, today)).toBeUndefined();
  });
});
