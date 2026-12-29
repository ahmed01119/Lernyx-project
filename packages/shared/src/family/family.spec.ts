import { describe, expect, it } from 'vitest';
import { parentCodeSchema } from './family.schemas.js';

describe('parentCodeSchema', () => {
  it('reads a code however it is typed', () => {
    for (const code of ['ABCD-EFGH', 'abcd efgh', ' abcdefgh ']) {
      expect(parentCodeSchema.parse({ code })).toEqual({ code: 'ABCDEFGH' });
    }
  });

  it('refuses what cannot be a parent code', () => {
    const errorOf = (code: string) =>
      parentCodeSchema.safeParse({ code }).error?.issues[0]?.message;
    expect(errorOf(' ')).toBe('REQUIRED');
    // Too short, a letter that is never used, and an access code (12 characters).
    for (const code of ['ABCD', 'ABCD-EFG0', 'ABCD-EFGH-JKMN']) {
      expect(errorOf(code)).toBe('INVALID_PARENT_CODE');
    }
  });
});
