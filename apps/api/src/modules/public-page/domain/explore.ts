import type { ExploreQuery, LocalizedName } from '@edu/shared';

/** For matching: lower case, and the Arabic letters people type in more than one way. */
export function simple(text: string): string {
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function distinct(names: LocalizedName[]): LocalizedName[] {
  const seen = new Map<string, LocalizedName>();
  for (const n of names) if (!seen.has(n.ar)) seen.set(n.ar, { ar: n.ar, en: n.en });
  return [...seen.values()];
}

/** What searching and ordering need of a course, a book or a teacher (M9.3). */
export interface Findable {
  /** Its own name first, then who teaches it. */
  names: string[];
  subjects: LocalizedName[];
  grades: LocalizedName[];
  /** Has something to see before paying; null where the filter does not apply. */
  free: boolean | null;
  rating: { average: number; count: number } | null;
  pricePiasters: number | null;
  publishedAt: string | null;
}

type Filter = Pick<ExploreQuery, 'q' | 'subject' | 'grade' | 'free'>;

/** Every word typed must be found somewhere: in a name, a subject or a grade. */
export function matches(item: Findable, filter: Filter): boolean {
  if (filter.subject && !item.subjects.some((s) => s.ar === filter.subject)) return false;
  if (filter.grade && !item.grades.some((g) => g.ar === filter.grade)) return false;
  if (filter.free && item.free === false) return false;
  const words = simple(filter.q ?? '');
  if (!words) return true;
  const text = simple(
    [...item.names, ...[...item.subjects, ...item.grades].flatMap((n) => [n.ar, n.en])].join(' '),
  );
  return words.split(' ').every((w) => text.includes(w));
}

/** Newest first unless asked otherwise; what has no rating or no price comes after what has. */
export function compare(sort: ExploreQuery['sort']): (a: Findable, b: Findable) => number {
  const newest = (a: Findable, b: Findable) =>
    (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '');
  if (sort === 'RATING') {
    return (a, b) =>
      (b.rating?.average ?? 0) - (a.rating?.average ?? 0) ||
      (b.rating?.count ?? 0) - (a.rating?.count ?? 0) ||
      newest(a, b);
  }
  if (sort === 'PRICE') {
    const price = (i: Findable) => i.pricePiasters ?? Number.MAX_SAFE_INTEGER;
    return (a, b) => price(a) - price(b) || newest(a, b);
  }
  return newest;
}
