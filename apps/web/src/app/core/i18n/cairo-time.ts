/**
 * Schedules are typed and shown in Egypt's time (M1.3), wherever the teacher's device is set.
 * `<input type="datetime-local">` holds a wall time without a zone ("2027-03-04T19:00"); these
 * helpers turn it into an instant and back, through the Africa/Cairo rules (summer time included).
 */
export const CAIRO = 'Africa/Cairo';

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: CAIRO,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Cairo's wall clock at an instant, as fields. */
function wall(at: Date): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of parts.formatToParts(at)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out;
}

/** Minutes Cairo is ahead of UTC at an instant. */
function offsetMinutes(at: Date): number {
  const w = wall(at);
  const asUtc = Date.UTC(w['year'], w['month'] - 1, w['day'], w['hour'], w['minute'], w['second']);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** "2027-03-04T19:00" in Cairo → ISO instant; null when the text is not such a value. */
export function cairoLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // The offset at the guess, then again at the corrected time (they differ only near a switch).
  let at = asUtc - offsetMinutes(new Date(asUtc)) * 60_000;
  at = asUtc - offsetMinutes(new Date(at)) * 60_000;
  return new Date(at).toISOString();
}

/** ISO instant → "2027-03-04T19:00" on Cairo's clock, for a datetime-local input. */
export function isoToCairoLocal(iso: string | Date): string {
  const w = wall(new Date(iso));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${w['year']}-${pad(w['month'])}-${pad(w['day'])}T${pad(w['hour'])}:${pad(w['minute'])}`;
}

/** Date and time options for showing a schedule on Cairo's clock. */
export const CAIRO_DATE_TIME: Intl.DateTimeFormatOptions = {
  timeZone: CAIRO,
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

/** A time of day on Cairo's clock: "4:20 PM". */
export const CAIRO_TIME: Intl.DateTimeFormatOptions = {
  timeZone: CAIRO,
  hour: 'numeric',
  minute: '2-digit',
};

/** A day on Cairo's calendar, short: "29 Dec". */
export const CAIRO_DATE: Intl.DateTimeFormatOptions = {
  timeZone: CAIRO,
  day: 'numeric',
  month: 'short',
};
