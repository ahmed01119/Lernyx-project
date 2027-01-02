import { addDays, type ChildWeek } from '@edu/shared';

// The weekly summary as a WhatsApp message (M6.3). The words around these values belong to the
// template Meta approved (docs/guides/whatsapp-setup.md); a change of order changes it too.

/** Titles listed under marks and under missed work; the rest are counted. */
const LISTED = 3;
const TITLE_MAX = 40;

const WORDS = {
  ar: {
    dates: 'ar-EG-u-nu-latn',
    range: (from: string, to: string) => `من ${from} إلى ${to}`,
    none: 'لا يوجد',
    mark: (best: number, max: number) => `${best} من ${max}`,
    unmarked: 'لم يكتمل التصحيح',
    more: (n: number) => `وغيرها: ${n}`,
    comma: '، ',
    came: (came: number, counted: number) => `حضر ${came} من ${counted}`,
    absent: 'غاب',
  },
  en: {
    dates: 'en-GB',
    range: (from: string, to: string) => `${from} to ${to}`,
    none: 'None',
    mark: (best: number, max: number) => `${best} of ${max}`,
    unmarked: 'not marked yet',
    more: (n: number) => `and ${n} more`,
    comma: ', ',
    came: (came: number, counted: number) => `came to ${came} of ${counted}`,
    absent: 'absent',
  },
} as const;

/**
 * The template's seven values: child, days, minutes watched, lessons finished, marks, missed, and
 * center sessions (M5.6c).
 */
export function weekMessage(
  child: string,
  from: string,
  week: Pick<ChildWeek, 'teachers' | 'marks' | 'missed' | 'attendance'>,
  locale: 'ar' | 'en',
): string[] {
  const words = WORDS[locale];
  const day = (d: string) =>
    new Intl.DateTimeFormat(words.dates, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      new Date(`${d}T00:00:00Z`),
    );
  const weekday = (at: string) =>
    new Intl.DateTimeFormat(words.dates, { weekday: 'long', timeZone: 'Africa/Cairo' }).format(
      new Date(at),
    );
  const list = (items: string[]) =>
    items.length === 0
      ? words.none
      : [
          ...items.slice(0, LISTED),
          ...(items.length > LISTED ? [words.more(items.length - LISTED)] : []),
        ].join(words.comma);
  const sum = (of: (t: ChildWeek['teachers'][number]) => number) =>
    String(week.teachers.reduce((total, t) => total + of(t), 0));
  return [
    line(child),
    words.range(day(from), day(addDays(from, 6))),
    sum((t) => t.watchedMinutes),
    sum((t) => t.lessonsFinished),
    list(
      week.marks.map((m) => {
        const mark =
          m.best === null || m.maxScore === null || m.pendingEssays > 0
            ? words.unmarked
            : words.mark(m.best, m.maxScore);
        return `${line(m.title)} (${mark})`;
      }),
    ),
    list(week.missed.map((m) => line(m.title))),
    sessions(),
  ];

  /** «حضر 3 من 4، غاب: الفيزياء (الثلاثاء)»; none when no session was marked. */
  function sessions(): string {
    const came = week.attendance.reduce((n, g) => n + g.rate.came, 0);
    const counted = week.attendance.reduce((n, g) => n + g.rate.counted, 0);
    if (counted === 0) return words.none;
    const absent = week.attendance.flatMap((g) =>
      g.marks
        .filter((m) => m.status === 'ABSENT')
        .map((m) => ({ at: m.startsAt, text: `${line(g.group.name)} (${weekday(m.startsAt)})` })),
    );
    absent.sort((a, b) => a.at.localeCompare(b.at));
    const total = words.came(came, counted);
    return absent.length
      ? `${total}${words.comma}${words.absent}: ${list(absent.map((a) => a.text))}`
      : total;
  }
}

/** Meta refuses values with line breaks, tabs or long runs of spaces. */
function line(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const letters = [...flat];
  return letters.length > TITLE_MAX ? `${letters.slice(0, TITLE_MAX - 1).join('')}…` : flat;
}
