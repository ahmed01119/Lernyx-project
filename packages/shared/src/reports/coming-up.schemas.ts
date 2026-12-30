// The student's "coming up" card (M4.5b-2, D95): what needs them in the next days, across
// every teacher they learn with, soonest first.

export const COMING_UP_LIMITS = {
  /** Days ahead the card looks. */
  days: 14,
  /** Items shown. */
  items: 8,
} as const;

export const COMING_UP_KINDS = [
  'EXAM_CLOSES',
  'EXAM_OPENS',
  'ASSIGNMENT_DUE',
  'EXTRA_ATTEMPT',
  'ACCESS_ENDS',
  // A live class at its time, or open now (M7.2).
  'LIVE_STARTS',
  'LIVE_NOW',
] as const;
export type ComingUpKind = (typeof COMING_UP_KINDS)[number];

/**
 * One thing coming up. A center group's online session has the group as its `target` and no `item` (M7.4). `item` is the exam, assignment or live class (null for access ending); `at` the
 * instant it closes, opens, starts or is due (null for an extra attempt with no closing time, and for
 * access ending); `endsOn` the access's last day (ACCESS_ENDS only); `attempts` the extra
 * attempts left (EXTRA_ATTEMPT only).
 */
export interface ComingUpItem {
  kind: ComingUpKind;
  teacher: { slug: string; name: string };
  target: { kind: 'COURSE' | 'BOOK' | 'GROUP'; id: string; title: string };
  item: { id: string; kind: 'EXAM' | 'ASSIGNMENT' | 'LIVE'; title: string } | null;
  at: string | null;
  endsOn: string | null;
  attempts: number | null;
}
