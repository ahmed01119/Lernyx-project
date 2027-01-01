import { describe, expect, it } from 'vitest';
import { isSummaryWeek, lastFullWeek } from './week.js';

describe('the summary week', () => {
  it('is the last Saturday to Friday that is over', () => {
    // 2027-01-02 is a Saturday.
    expect(lastFullWeek('2027-01-01')).toBe('2026-12-19');
    expect(lastFullWeek('2027-01-02')).toBe('2026-12-26');
    expect(lastFullWeek('2027-01-08')).toBe('2026-12-26');
    expect(lastFullWeek('2027-01-09')).toBe('2027-01-02');
  });

  it('goes back eight weeks, from Saturdays only', () => {
    expect(isSummaryWeek('2026-12-26', '2027-01-02')).toBe(true);
    expect(isSummaryWeek('2026-11-07', '2027-01-02')).toBe(true);
    for (const from of ['2027-01-02', '2026-10-31', '2026-12-27']) {
      expect(isSummaryWeek(from, '2027-01-02')).toBe(false);
    }
  });
});
