import { describe, expect, it } from 'vitest';
import { lastDays, monthSoFar } from './dashboard.service.js';

describe('dashboard days', () => {
  it('takes the last seven days, today included', () => {
    expect(lastDays('2026-12-03', 7)).toEqual({ from: '2026-11-27', to: '2026-12-03' });
  });

  it('compares this month so far with the same days of last month', () => {
    expect(monthSoFar('2026-12-27')).toEqual({
      month: { from: '2026-12-01', to: '2026-12-27' },
      before: { from: '2026-11-01', to: '2026-11-27' },
      days: 27,
    });
  });

  it('cuts last month at its last day, and crosses the year', () => {
    expect(monthSoFar('2027-03-31').before).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(monthSoFar('2027-01-15').before).toEqual({ from: '2026-12-01', to: '2026-12-15' });
  });
});
