import { COMPLAINT_LIMITS } from '@edu/shared';

const DAY = 86_400_000;

interface EscalationState {
  status: 'NEW' | 'ANSWERED' | 'CLOSED';
  studentUserId: string;
  escalatedAt: Date | null;
  closedAt: Date | null;
  closedByUserId: string | null;
}

/**
 * Whether the sender may take a complaint to Lernova (M6.4b): the team left them without an answer
 * for some days, or it was closed by someone other than them not long ago. Once only. The wait
 * runs from the first message the team has not answered, so writing again does not start it over.
 */
export function mayEscalate(
  c: EscalationState,
  thread: { fromTeam: boolean; createdAt: Date }[],
  now: Date,
): boolean {
  if (c.escalatedAt) return false;
  if (c.status === 'CLOSED') {
    const kept = COMPLAINT_LIMITS.escalateClosedDays * DAY;
    return (
      c.closedByUserId !== c.studentUserId &&
      !!c.closedAt &&
      now.getTime() - c.closedAt.getTime() <= kept
    );
  }
  const since = thread[thread.findLastIndex((m) => m.fromTeam) + 1]?.createdAt;
  return !!since && now.getTime() - since.getTime() >= COMPLAINT_LIMITS.escalateDays * DAY;
}
