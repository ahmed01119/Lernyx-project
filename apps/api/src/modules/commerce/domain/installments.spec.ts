import { splitPrice } from '@edu/shared';
import { describe, expect, it } from 'vitest';
import { dueDays, lastsLonger, offerOf, openUntil } from './installments.js';

const today = '2027-01-10';
const terms = { count: 3, everyDays: 30 };

describe('installments', () => {
  it('splits a price into whole pounds, the rest on the first part', () => {
    expect(splitPrice(50000, 3)).toEqual([16800, 16600, 16600]);
    expect(splitPrice(60000, 2)).toEqual([30000, 30000]);
    expect(splitPrice(12345, 2)).toEqual([6245, 6100]);
  });

  it('spreads the days from today', () => {
    expect(dueDays(today, terms)).toEqual(['2027-01-10', '2027-02-09', '2027-03-11']);
  });

  it('is offered only when every part is due while the access lasts', () => {
    const offer = (access: Parameters<typeof offerOf>[1], price = 60000) =>
      offerOf(price, access, terms, today);
    expect(offer({ kind: 'FOREVER' })?.amounts).toEqual([20000, 20000, 20000]);
    expect(offer({ kind: 'UNTIL_DATE', until: '2027-03-11' })).not.toBeNull();
    expect(offer({ kind: 'UNTIL_DATE', until: '2027-03-10' })).toBeNull();
    expect(offer({ kind: 'DAYS', days: 61 })).not.toBeNull();
    expect(offer({ kind: 'DAYS', days: 60 })).toBeNull();
    expect(offer({ kind: 'FOREVER' }, 200)).toBeNull();
    expect(offerOf(60000, { kind: 'FOREVER' }, null, today)).toBeNull();
  });

  it('keeps access open a few days past the next part', () => {
    expect(openUntil(null, '2027-02-09', today)).toBe('2027-02-12');
    expect(openUntil('2027-02-10', '2027-02-09', today)).toBe('2027-02-10');
    // Paid so late that the next one is past too: still a few days.
    expect(openUntil(null, '2027-01-01', today)).toBe('2027-01-13');
    expect(openUntil('2027-06-30', null, today)).toBe('2027-06-30');
    expect(openUntil(null, null, today)).toBeNull();
  });

  it('compares last days, where none is the longest', () => {
    expect(lastsLonger(null, today)).toBe(true);
    expect(lastsLonger(today, null)).toBe(false);
    expect(lastsLonger(today, today)).toBe(false);
  });
});
