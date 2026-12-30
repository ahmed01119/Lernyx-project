import { LIVE_LIMITS } from '@edu/shared';

interface OpenClass {
  openedAt: Date;
  hostSeenAt: Date | null;
}

/**
 * When an open class ends by itself (M7.2), or null while it goes on: once no host was in the room
 * for LIVE_LIMITS.hostAwayMinutes (counted from the last opening at the earliest), or
 * LIVE_LIMITS.maxOpenHours after the last opening.
 */
export function closesAt(live: OpenClass, now: Date): Date | null {
  const latest = new Date(live.openedAt.getTime() + LIVE_LIMITS.maxOpenHours * 3_600_000);
  if (now >= latest) return latest;
  const seen = Math.max(live.openedAt.getTime(), live.hostSeenAt?.getTime() ?? 0);
  return now.getTime() - seen >= LIVE_LIMITS.hostAwayMinutes * 60_000 ? now : null;
}
