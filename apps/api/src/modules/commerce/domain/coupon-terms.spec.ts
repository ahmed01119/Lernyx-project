import { couponIssueNow, discounted } from './coupon-terms.js';

describe('coupon terms', () => {
  it('leaves whole pounds, rounded down for the student', () => {
    expect(discounted(30000, { kind: 'PERCENT', percent: 20 })).toEqual({
      pricePiasters: 24000,
      discountPiasters: 6000,
    });
    expect(discounted(15000, { kind: 'PERCENT', percent: 15 })).toEqual({
      pricePiasters: 12700,
      discountPiasters: 2300,
    });
    expect(discounted(30000, { kind: 'AMOUNT', amountPiasters: 5000 })).toEqual({
      pricePiasters: 25000,
      discountPiasters: 5000,
    });
  });

  it('does not apply when nothing would be left to pay', () => {
    expect(discounted(5000, { kind: 'AMOUNT', amountPiasters: 5000 })).toBeUndefined();
    expect(discounted(5000, { kind: 'AMOUNT', amountPiasters: 9000 })).toBeUndefined();
    expect(discounted(100, { kind: 'PERCENT', percent: 10 })).toBeUndefined();
  });

  it('says why a coupon does not work', () => {
    const coupon = { active: true, expiresOn: '2027-01-10', maxUses: 2, oncePerStudent: true };
    const why = (change: object, all = 0, mine = 0, today = '2027-01-10') =>
      couponIssueNow({ ...coupon, ...change }, { all, mine }, today);
    expect(why({})).toBeNull();
    expect(why({}, 1)).toBeNull();
    expect(why({ active: false })).toBe('CLOSED');
    expect(why({}, 0, 0, '2027-01-11')).toBe('EXPIRED');
    expect(why({}, 1, 1)).toBe('ALREADY_USED');
    expect(why({ oncePerStudent: false }, 1, 1)).toBeNull();
    expect(why({}, 2)).toBe('USED_UP');
    expect(why({ maxUses: null, expiresOn: null }, 999, 0, '2099-01-01')).toBeNull();
  });
});
