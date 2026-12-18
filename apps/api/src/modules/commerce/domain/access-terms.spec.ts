import { describe, expect, it } from 'vitest';
import { columnsOf, termsOf } from './access-terms.js';

describe('access terms', () => {
  it('turns each kind into columns and back', () => {
    const all = [
      { kind: 'UNTIL_DATE', until: '2027-06-30' },
      { kind: 'DAYS', days: 90 },
      { kind: 'FOREVER' },
    ] as const;
    for (const terms of all) expect(termsOf(columnsOf(terms))).toEqual(terms);
  });

  it('clears the columns a kind does not use', () => {
    expect(columnsOf({ kind: 'FOREVER' })).toEqual({
      accessKind: 'FOREVER',
      accessUntil: null,
      accessDays: null,
    });
  });
});
