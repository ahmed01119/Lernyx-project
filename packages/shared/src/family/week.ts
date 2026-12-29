// The week of a parent's summary (M6.2, D103): Saturday to Friday, on Egypt's calendar.

const DAY_MS = 86_400_000;

/** `days` after a calendar day (YYYY-MM-DD). */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Saturday that begins the last week that is over, for a day on Egypt's calendar. */
export function lastFullWeek(today: string): string {
  const sinceSaturday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 1) % 7;
  return addDays(today, -sinceSaturday - 7);
}

/** Weeks a parent can look back, the last full one included. */
export const FAMILY_WEEKS = 8;

/** Whether a summary exists for the week starting on `from`: over, and not too long ago. */
export function isSummaryWeek(from: string, today: string): boolean {
  const last = lastFullWeek(today);
  for (let i = 0; i < FAMILY_WEEKS; i++) if (addDays(last, -7 * i) === from) return true;
  return false;
}
