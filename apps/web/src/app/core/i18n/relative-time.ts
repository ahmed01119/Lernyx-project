/**
 * «قبل 5 دقائق» for the last week, the date after that (M4.2, M4.3). `locale` is the Intl locale
 * of the active language.
 */
export function relativeTime(iso: string, locale: string, now = Date.now()): string {
  const at = new Date(iso);
  const seconds = Math.round((at.getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 7 * 86_400) return rtf.format(Math.round(seconds / 86_400), 'day');
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(at);
}
