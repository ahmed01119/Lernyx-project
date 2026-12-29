/** What decides whether an exam or assignment was missed (see MarkSignals.ofStudent). */
export interface MissedCandidate {
  kind: 'EXAM' | 'ASSIGNMENT';
  publishAt: Date | null;
  releaseAt: Date | null;
  closesAt: Date | null;
  dueAt: Date | null;
  extras: unknown[];
  used: number;
  sent: boolean;
  handedIn: boolean;
}

/**
 * When an item ended without the child, or null (M6.2): an exam that closed or an assignment that
 * was due between `start` and `end`, out by then, while the child held the course (`since`), with
 * nothing sent. An exam the teacher gave extra attempts for, or one begun, is not missed.
 */
export function missedAt(i: MissedCandidate, since: Date, start: Date, end: Date): Date | null {
  const at = i.kind === 'EXAM' ? i.closesAt : i.dueAt;
  if (!at || at < start || at >= end || since >= at) return null;
  if ((i.publishAt && i.publishAt >= at) || (i.releaseAt && i.releaseAt >= at)) return null;
  if (i.sent || i.handedIn || i.used > 0 || i.extras.length > 0) return null;
  return at;
}
