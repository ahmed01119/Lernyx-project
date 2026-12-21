import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  formatCode,
  normalizeCode,
  redeemCodeSchema,
} from './codes.schemas.js';

describe('access codes', () => {
  it('reads a code however it is typed', () => {
    expect(normalizeCode('abcd-efgh-jkmn')).toBe('ABCDEFGHJKMN');
    expect(normalizeCode(' ABCD EFGH JKMN ')).toBe('ABCDEFGHJKMN');
    expect(normalizeCode('٢٣٤٥-EFGH-JKMN')).toBe('2345EFGHJKMN');
  });

  it('refuses what cannot be a code', () => {
    expect(normalizeCode('ABCD-EFGH-JKM')).toBeNull();
    expect(normalizeCode('ABCD-EFGH-JKM0')).toBeNull();
    expect(normalizeCode('ABCD-EFGH-JKMI')).toBeNull();
    expect(normalizeCode('')).toBeNull();
  });

  it('checks a typed code before looking it up', () => {
    const message = (code: string) =>
      redeemCodeSchema.safeParse({ code }).error?.issues[0]?.message;
    expect(redeemCodeSchema.parse({ code: 'abcd-efgh-jkmn' })).toEqual({ code: 'ABCDEFGHJKMN' });
    expect(message(' ')).toBe('REQUIRED');
    expect(message('ABCD')).toBe('INVALID_CODE');
  });

  it('prints in groups of four', () => {
    expect(formatCode('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
  });

  it('leaves out characters that look alike', () => {
    for (const ch of '01OIL') expect(CODE_ALPHABET).not.toContain(ch);
    expect(CODE_ALPHABET.length ** CODE_LENGTH).toBeGreaterThan(1e17);
  });
});
