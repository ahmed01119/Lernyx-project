/** Sections beside "More" in the phone bar. */
export const PHONE_BAR_SIZE = 4;
const UNCHOSEN = 1000;

/**
 * Splits the sections between the phone bar and "More". The bar takes those with the lowest
 * `phone` number, then the first of the others, so a member with few permissions still gets a
 * full bar. Both lists keep the menu's own order.
 */
export function splitForPhone<T extends { phone?: number }>(
  items: readonly T[],
): { bar: T[]; more: T[] } {
  const chosen = new Set(
    [...items]
      .sort((a, b) => (a.phone ?? UNCHOSEN) - (b.phone ?? UNCHOSEN) || 0)
      .slice(0, PHONE_BAR_SIZE),
  );
  return { bar: items.filter((i) => chosen.has(i)), more: items.filter((i) => !chosen.has(i)) };
}
