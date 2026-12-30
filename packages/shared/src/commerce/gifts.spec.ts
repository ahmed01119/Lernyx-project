import { describe, expect, it } from 'vitest';
import { giftState } from './gifts.schemas.js';

describe('giftState', () => {
  it('is ready through its last day, then expired', () => {
    expect(giftState('AVAILABLE', null, '2027-01-10')).toBe('READY');
    expect(giftState('AVAILABLE', '2027-01-10', '2027-01-10')).toBe('READY');
    expect(giftState('AVAILABLE', '2027-01-09', '2027-01-10')).toBe('EXPIRED');
  });

  it('stays used or stopped after its last day', () => {
    expect(giftState('REDEEMED', '2027-01-09', '2027-01-10')).toBe('USED');
    expect(giftState('DISABLED', '2027-01-09', '2027-01-10')).toBe('STOPPED');
  });
});
