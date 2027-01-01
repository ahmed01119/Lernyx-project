import { describe, expect, it } from 'vitest';
import { compare, type Findable, matches } from './explore.js';

const item = (change: Partial<Findable> = {}): Findable => ({
  names: ['مراجعة الكهربية', 'أ. هاني كمال'],
  subjects: [{ ar: 'الفيزياء', en: 'Physics' }],
  grades: [{ ar: 'الثالث الثانوي', en: 'Third secondary' }],
  free: false,
  rating: null,
  pricePiasters: null,
  publishedAt: '2026-12-01T00:00:00.000Z',
  ...change,
});

describe('matches', () => {
  it('finds every word, wherever it is and however it is typed', () => {
    expect(matches(item(), { q: 'مراجعه هانى' })).toBe(true);
    expect(matches(item(), { q: 'PHYSICS  اَحمد' })).toBe(false);
    expect(matches(item(), { q: 'physics الكهربيه' })).toBe(true);
    expect(matches(item(), { q: '  ' })).toBe(true);
  });

  it('narrows by subject, grade and what is free', () => {
    expect(matches(item(), { subject: 'الفيزياء', grade: 'الثالث الثانوي' })).toBe(true);
    expect(matches(item(), { subject: 'الكيمياء' })).toBe(false);
    expect(matches(item(), { free: true })).toBe(false);
    expect(matches(item({ free: null }), { free: true })).toBe(true);
  });
});

describe('compare', () => {
  const old = item({ publishedAt: '2026-01-01T00:00:00.000Z', pricePiasters: 5000 });
  const rated = item({ rating: { average: 4.5, count: 9 }, pricePiasters: 9000 });
  const fresh = item({ publishedAt: '2026-12-20T00:00:00.000Z' });

  it('orders by day, rating or price, with nothing to compare last', () => {
    expect([old, rated, fresh].sort(compare('NEW'))).toEqual([fresh, rated, old]);
    expect([old, fresh, rated].sort(compare('RATING'))).toEqual([rated, fresh, old]);
    expect([fresh, rated, old].sort(compare('PRICE'))).toEqual([old, rated, fresh]);
  });
});
