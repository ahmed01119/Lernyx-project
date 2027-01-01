import type { ComingUpKind } from '@edu/shared';

const DAY_MS = 86_400_000;

/** An exam or assignment and what the student did in it (see MarkSignals.ofStudent). */
export interface ItemState {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  publishAt: Date | null;
  releaseAt: Date | null;
  opensAt: Date | null;
  closesAt: Date | null;
  maxAttempts: number | null;
  dueAt: Date | null;
  extras: { attempts: number; closesAt: Date | null }[];
  used: number;
  sent: boolean;
  seen: boolean;
  handedIn: boolean;
}

/** What one exam or assignment asks of the student now, if anything. */
export interface ItemComing {
  kind: Exclude<ComingUpKind, 'ACCESS_ENDS' | 'LIVE_STARTS' | 'LIVE_NOW'>;
  at: Date | null;
  attempts: number | null;
}

/**
 * The student's "coming up" rules (M4.5b-2, D95), within `days` of `now`:
 * - an extra attempt the teacher gave and the student has not used, while the exam is open for
 *   them (with no closing time, or later than the window, it still shows: it is theirs to use);
 * - an exam the student never sent that closes in the window while open, or opens in it;
 * - an assignment due in the window that the student never sent.
 * The item must be out for the student by then. Answers already seen end the exam for them.
 */
export function itemComing(item: ItemState, now: Date, days: number): ItemComing | null {
  const until = new Date(now.getTime() + days * DAY_MS);
  const out = (at: Date) =>
    (!item.publishAt || item.publishAt <= at) && (!item.releaseAt || item.releaseAt <= at);
  const inWindow = (at: Date | null): at is Date => !!at && at > now && at <= until;
  const openNow = !item.opensAt || item.opensAt <= now;

  if (item.kind === 'ASSIGNMENT') {
    if (item.handedIn || item.sent || !out(now) || !inWindow(item.dueAt)) return null;
    return { kind: 'ASSIGNMENT_DUE', at: item.dueAt, attempts: null };
  }
  if (item.seen) return null;
  if (item.extras.length) {
    const given = (item.maxAttempts ?? 1) + item.extras.reduce((n, e) => n + e.attempts, 0);
    const own = item.extras
      .map((e) => e.closesAt)
      .reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null);
    const closes = item.closesAt && own && own > item.closesAt ? own : item.closesAt;
    const left = given - item.used;
    if (left > 0 && openNow && out(now) && (!closes || closes > now)) {
      return { kind: 'EXTRA_ATTEMPT', at: closes, attempts: left };
    }
    return null;
  }
  if (item.sent) return null;
  if (item.opensAt && inWindow(item.opensAt) && out(item.opensAt)) {
    return { kind: 'EXAM_OPENS', at: item.opensAt, attempts: null };
  }
  if (openNow && out(now) && inWindow(item.closesAt)) {
    return { kind: 'EXAM_CLOSES', at: item.closesAt, attempts: null };
  }
  return null;
}
