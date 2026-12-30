import { HELP_LIMITS, REPLY_GAP } from '@edu/shared';
import { westernDigits } from '../../ai/domain/hide-people.js';
import { clean, type TalkMessage } from './faq.js';

/** The words sent of one conversation: its latest messages. */
const TALK_WORDS = 6000;
/** The words sent of what the team keeps: common questions first, then saved replies. */
const SOURCE_WORDS = 12_000;

/** The end of a conversation up to a length, oldest first. */
export function latestTalk(messages: TalkMessage[]): TalkMessage[] {
  const kept: TalkMessage[] = [];
  let left = TALK_WORDS;
  for (const m of [...messages].reverse()) {
    if (kept.length && m.body.length > left) break;
    kept.unshift({ fromTeam: m.fromTeam, body: m.body });
    left -= m.body.length;
  }
  return kept;
}

/** What fits of the team's texts, in their order; one too long is passed over. */
export function fitting<T>(texts: T[], lengthOf: (t: T) => number, room = SOURCE_WORDS): T[] {
  let left = room;
  return texts.filter((t) => {
    const fits = lengthOf(t) <= left;
    if (fits) left -= lengthOf(t);
    return fits;
  });
}

const MONTHS =
  'يناير|فبراير|مارس|أبريل|ابريل|إبريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر|January|February|March|April|May|June|July|August|September|October|November|December';
/** Sums of money, times of day and dates. */
const FACTS = new RegExp(
  [
    String.raw`\d[\d.,]*\s*(?:جنيه(?:ا|ًا|ات)?|ج\.م\.?|EGP|L\.?E\b\.?|pounds?)`,
    String.raw`(?:الساعة|الساعه)\s*\d{1,2}(?::\d{2})?`,
    String.raw`\d{1,2}(?::\d{2})?\s*(?:am|pm|صباح(?:ا|ًا)|مساء(?:ً)?)`,
    String.raw`\d{1,2}:\d{2}`,
    String.raw`\d{1,2}[/-]\d{1,2}[/-]\d{2,4}`,
    String.raw`\d{1,2}\s+(?:${MONTHS})`,
    String.raw`(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}`,
  ].join('|'),
  'giu',
);
const numbersOf = (text: string) => text.match(/\d+(?:[.:/-]\d+)*/g) ?? [];

/**
 * The reply as it lands in the box, or null when it cannot be used. A sum, a time or a date that
 * the team wrote nowhere becomes a gap to fill in (D121): only what looks like one is caught, so
 * the reply is still read over before it is sent.
 */
export function readReply(raw: string, teamWrote: string[]): string | null {
  const known = new Set(numbersOf(westernDigits(teamWrote.join('\n'))));
  const body = clean(westernDigits(raw).replace(/\[(?:\.{2,}|…)\]/g, REPLY_GAP)).replace(
    FACTS,
    (fact) => (numbersOf(fact).every((n) => known.has(n)) ? fact : REPLY_GAP),
  );
  return body && body.length <= HELP_LIMITS.body ? body : null;
}
