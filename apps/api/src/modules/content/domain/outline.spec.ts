import { describe, expect, it } from 'vitest';
import { isSameOutline, nextPosition } from './outline.js';

const current = [
  { id: 'u1', lessonIds: ['l1', 'l2'] },
  { id: 'u2', lessonIds: ['l3'] },
];

describe('isSameOutline', () => {
  it('accepts a new order of the same units and lessons, including a move between units', () => {
    expect(
      isSameOutline(current, [
        { id: 'u2', lessonIds: ['l3', 'l1'] },
        { id: 'u1', lessonIds: ['l2'] },
      ]),
    ).toBe(true);
  });

  it('rejects a missing, extra or repeated item', () => {
    expect(isSameOutline(current, [{ id: 'u1', lessonIds: ['l1', 'l2', 'l3'] }])).toBe(false);
    expect(
      isSameOutline(current, [
        { id: 'u1', lessonIds: ['l1', 'l2'] },
        { id: 'u2', lessonIds: ['l3', 'l4'] },
      ]),
    ).toBe(false);
    expect(
      isSameOutline(current, [
        { id: 'u1', lessonIds: ['l1', 'l1'] },
        { id: 'u2', lessonIds: ['l3'] },
      ]),
    ).toBe(false);
  });
});

describe('nextPosition', () => {
  it('appends after the highest position', () => {
    expect(nextPosition([])).toBe(0);
    expect(nextPosition([0, 4, 2])).toBe(5);
  });
});
