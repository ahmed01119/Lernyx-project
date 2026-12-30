import type { UnitOutline } from '@edu/shared';
import { moveLesson, moveUnit, sameOrder } from './outline';

const lesson = (id: string, unitId: string) => ({
  id,
  unitId,
  title: id,
  description: null,
  version: 1,
  visibility: 'WITH_COURSE' as const,
  releaseAt: null,
  isFreePreview: false,
  media: [],
  kind: 'LESSON' as const,
  exam: null,
  assignment: null,
  live: null,
});

const units: UnitOutline[] = [
  { id: 'u1', title: 'One', lessons: [lesson('a', 'u1'), lesson('b', 'u1')] },
  { id: 'u2', title: 'Two', lessons: [lesson('c', 'u2')] },
];

const shape = (list: UnitOutline[]) =>
  list.map((u) => [u.id, u.lessons.map((l) => `${l.id}@${l.unitId}`)]);

describe('outline moves', () => {
  it('moves a unit and leaves the input untouched', () => {
    expect(shape(moveUnit(units, 0, 1))).toEqual([
      ['u2', ['c@u2']],
      ['u1', ['a@u1', 'b@u1']],
    ]);
    expect(shape(units)[0][0]).toBe('u1');
  });

  it('moves a lesson into another unit and records its new unit', () => {
    const next = moveLesson(units, { unitId: 'u1', index: 1 }, { unitId: 'u2', index: 0 });
    expect(shape(next)).toEqual([
      ['u1', ['a@u1']],
      ['u2', ['b@u2', 'c@u2']],
    ]);
    expect(sameOrder(next, units)).toBe(false);
    expect(sameOrder(moveUnit(units, 1, 1), units)).toBe(true);
  });
});
