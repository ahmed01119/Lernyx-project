import { describe, expect, it } from 'vitest';
import { bucketFor, filled } from './reports.service.js';

describe('report bars', () => {
  it('counts by day up to two months, by month after', () => {
    expect(bucketFor({ from: '2026-11-01', to: '2026-12-31' })).toBe('DAY');
    expect(bucketFor({ from: '2026-10-30', to: '2026-12-31' })).toBe('MONTH');
  });

  it('gives every day of the period, zero where nothing happened', () => {
    const q = { from: '2026-02-27', to: '2026-03-02' };
    expect(filled(q, 'DAY', [{ at: '2026-03-01', value: 4 }])).toEqual([
      { at: '2026-02-27', value: 0 },
      { at: '2026-02-28', value: 0 },
      { at: '2026-03-01', value: 4 },
      { at: '2026-03-02', value: 0 },
    ]);
  });

  it('gives every month, the first one even when the period starts late in it', () => {
    const q = { from: '2026-01-31', to: '2026-04-02' };
    expect(filled(q, 'MONTH', [{ at: '2026-03', value: 7 }]).map((p) => p.at)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
  });
});
