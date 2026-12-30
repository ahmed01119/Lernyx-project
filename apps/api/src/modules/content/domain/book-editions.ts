/** What a rule needs to know of an edition. */
interface Edition {
  number: number;
  givenToHolders: boolean;
}

/**
 * The edition a student reads (M9.2, D117): the one in force when they got or last paid for the
 * book, or a later one the teacher gave to everybody holding it.
 */
export function editionFor(held: number | null, editions: Edition[]): number {
  return Math.max(held ?? 1, ...editions.filter((e) => e.givenToHolders).map((e) => e.number));
}
