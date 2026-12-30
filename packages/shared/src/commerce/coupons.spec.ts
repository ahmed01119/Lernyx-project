import { describe, expect, it } from 'vitest';
import { createCouponSchema, normalizeCoupon } from './coupons.schemas.js';

describe('coupons', () => {
  it('reads a code however it is typed', () => {
    expect(normalizeCoupon(' ramadan-٢٠ ')).toBe('RAMADAN20');
    expect(normalizeCoupon('AB')).toBeNull();
    expect(normalizeCoupon('A'.repeat(21))).toBeNull();
    expect(normalizeCoupon('خصم20')).toBeNull();
  });

  it('never makes anything free', () => {
    const base = {
      code: 'x10',
      target: null,
      oncePerStudent: true,
      maxUses: null,
      expiresOn: null,
    };
    const ok = (discount: object) => createCouponSchema.safeParse({ ...base, discount }).success;
    expect(ok({ kind: 'PERCENT', percent: 99 })).toBe(true);
    expect(ok({ kind: 'PERCENT', percent: 100 })).toBe(false);
    expect(ok({ kind: 'AMOUNT', amountPiasters: 0 })).toBe(false);
    expect(ok({ kind: 'AMOUNT', percent: 10 })).toBe(false);
  });
});
