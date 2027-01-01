import { describe, expect, it } from 'vitest';
import { editionFor } from './book-editions.js';

const editions = (...given: number[]) =>
  [1, 2, 3].map((number) => ({ number, givenToHolders: given.includes(number) }));

describe('editionFor', () => {
  it('stays on the edition bought', () => {
    expect(editionFor(1, editions())).toBe(1);
    expect(editionFor(3, editions())).toBe(3);
    expect(editionFor(null, [])).toBe(1);
  });

  it('moves up to the last one given to holders, never down', () => {
    expect(editionFor(1, editions(2))).toBe(2);
    expect(editionFor(1, editions(3))).toBe(3);
    expect(editionFor(3, editions(2))).toBe(3);
  });
});
