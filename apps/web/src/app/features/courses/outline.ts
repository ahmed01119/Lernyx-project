import type { UnitOutline } from '@edu/shared';

// Pure moves on a course outline, applied locally before the API confirms them.

function copy(units: UnitOutline[]): UnitOutline[] {
  return units.map((u) => ({ ...u, lessons: [...u.lessons] }));
}

export function moveUnit(units: UnitOutline[], from: number, to: number): UnitOutline[] {
  const next = copy(units);
  if (from === to || to < 0 || to >= next.length) return next;
  const [unit] = next.splice(from, 1);
  next.splice(to, 0, unit);
  return next;
}

/** Moves a lesson within its unit or into another unit, at `toIndex` there. */
export function moveLesson(
  units: UnitOutline[],
  from: { unitId: string; index: number },
  to: { unitId: string; index: number },
): UnitOutline[] {
  const next = copy(units);
  const source = next.find((u) => u.id === from.unitId);
  const target = next.find((u) => u.id === to.unitId);
  if (!source || !target || !source.lessons[from.index]) return next;
  const [lesson] = source.lessons.splice(from.index, 1);
  const index = Math.max(0, Math.min(to.index, target.lessons.length));
  target.lessons.splice(index, 0, { ...lesson, unitId: target.id });
  return next;
}

/** Whether two outlines have the same order (nothing to save). */
export function sameOrder(a: UnitOutline[], b: UnitOutline[]): boolean {
  const key = (units: UnitOutline[]) =>
    units.map((u) => `${u.id}:${u.lessons.map((l) => l.id).join(',')}`).join('|');
  return key(a) === key(b);
}
