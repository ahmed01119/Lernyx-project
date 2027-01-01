import type { PlanLimits, SubscriptionState } from '@edu/shared';

// Subscription rules (D26, D64). Pure functions: the status is derived from dates, never stored.

const DAY_MS = 86_400_000;

export interface SubscriptionDates {
  isTrial: boolean;
  startsAt: Date;
  endsAt: Date;
  graceDays: number;
  canceledAt: Date | null;
}

export function graceEndsAt(sub: Pick<SubscriptionDates, 'endsAt' | 'graceDays'>): Date {
  return new Date(sub.endsAt.getTime() + sub.graceDays * DAY_MS);
}

/** The subscription in force: the latest one that has started and is not canceled. */
export function currentOf<T extends SubscriptionDates>(subs: T[], now: Date): T | undefined {
  return subs
    .filter((s) => !s.canceledAt && s.startsAt <= now)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
}

/** The next subscription waiting to start (a renewal or a downgrade). */
export function nextOf<T extends SubscriptionDates>(subs: T[], now: Date): T | undefined {
  return subs
    .filter((s) => !s.canceledAt && s.startsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
}

export function stateOf(current: SubscriptionDates | undefined, now: Date): SubscriptionState {
  if (!current) return 'NONE';
  if (now < current.endsAt) return current.isTrial ? 'TRIAL' : 'ACTIVE';
  if (now < graceEndsAt(current)) return 'GRACE';
  return 'EXPIRED';
}

export { subscriptionAllowsWrites as allowsWrites } from '@edu/shared';

/**
 * When a newly bought subscription starts (D64):
 * - nothing running (none, grace or expired): now;
 * - a bigger plan (more students, the primary limit, D25; for a center also more branches,
 *   D96, or more teachers, D97): now, as an upgrade;
 * - the same or a smaller plan: when everything already bought ends (renewal or downgrade).
 */
export function startOfNewSubscription(
  now: Date,
  state: SubscriptionState,
  currentLimits: PlanLimits | undefined,
  newLimits: PlanLimits,
  lastPaidEnd: Date | undefined,
): { startsAt: Date; upgrade: boolean } {
  if (state === 'NONE' || state === 'GRACE' || state === 'EXPIRED' || !currentLimits) {
    return { startsAt: now, upgrade: false };
  }
  if (
    newLimits.maxStudents > currentLimits.maxStudents ||
    newLimits.maxBranches > currentLimits.maxBranches ||
    newLimits.maxTeachers > currentLimits.maxTeachers
  ) {
    return { startsAt: now, upgrade: true };
  }
  return { startsAt: lastPaidEnd && lastPaidEnd > now ? lastPaidEnd : now, upgrade: false };
}

/** Adds calendar months, keeping the time of day; the 31st clamps to the month's last day. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export { usageLevel } from '@edu/shared';
