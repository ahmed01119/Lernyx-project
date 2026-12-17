// Pure rules for a course outline (units and their lessons), kept free of the database.

export interface OutlineUnit {
  id: string;
  lessonIds: string[];
}

/**
 * Whether a requested order lists exactly the course's current units and lessons, each once.
 * Anything else means the client's copy is stale (someone added or removed an item meanwhile).
 */
export function isSameOutline(current: OutlineUnit[], requested: OutlineUnit[]): boolean {
  const currentUnits = new Set(current.map((u) => u.id));
  const currentLessons = new Set(current.flatMap((u) => u.lessonIds));
  const requestedUnits = requested.map((u) => u.id);
  const requestedLessons = requested.flatMap((u) => u.lessonIds);

  return sameMembers(currentUnits, requestedUnits) && sameMembers(currentLessons, requestedLessons);
}

function sameMembers(expected: Set<string>, given: string[]): boolean {
  return (
    given.length === expected.size &&
    new Set(given).size === given.length &&
    given.every((id) => expected.has(id))
  );
}

/** Position for an item appended after `existing` positions. */
export function nextPosition(existing: number[]): number {
  return existing.length === 0 ? 0 : Math.max(...existing) + 1;
}
