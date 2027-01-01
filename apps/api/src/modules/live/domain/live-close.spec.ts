import { describe, expect, it } from 'vitest';
import { closesAt } from './live-close.js';

const at = (time: string) => new Date(`2027-01-10T${time}:00Z`);

describe('ending a forgotten class', () => {
  it('goes on while a host is there, or left a short while ago', () => {
    const live = { openedAt: at('10:00'), hostSeenAt: at('11:00') };
    expect(closesAt(live, at('11:29'))).toBeNull();
    expect(closesAt(live, at('11:30'))).toEqual(at('11:30'));
  });

  it('counts from the last opening, not from a host seen before it', () => {
    const again = { openedAt: at('12:00'), hostSeenAt: at('11:00') };
    expect(closesAt(again, at('12:10'))).toBeNull();
    expect(closesAt({ openedAt: at('12:00'), hostSeenAt: null }, at('12:30'))).toEqual(at('12:30'));
  });

  it('ends at the longest a class may stay open, even with a host inside', () => {
    const live = { openedAt: at('10:00'), hostSeenAt: at('15:59') };
    expect(closesAt(live, at('16:05'))).toEqual(at('16:00'));
  });
});
