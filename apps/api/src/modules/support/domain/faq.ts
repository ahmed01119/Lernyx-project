import { FAQ_LIMITS, type FaqGap, type FaqPlace, type HelpAbout } from '@edu/shared';
import { HIDDEN } from '../../ai/domain/hide-people.js';

/** The words kept of one request with its answers: enough for a real conversation. */
const WORDS_PER_REQUEST = 3000;

export interface TalkMessage {
  fromTeam: boolean;
  body: string;
}

/** The start of a conversation up to a length, whole messages first. */
export function trimTalk(messages: TalkMessage[]): TalkMessage[] {
  const kept: TalkMessage[] = [];
  let left = WORDS_PER_REQUEST;
  for (const m of messages) {
    if (left <= 0) break;
    kept.push({ fromTeam: m.fromTeam, body: m.body.slice(0, left) });
    left -= m.body.length;
  }
  return kept;
}

/** One group of requests as the AI answers it; `requests` are their numbers, from 1. */
export interface DraftGroup {
  requests: number[];
  question: string;
  answer: string | null;
  gap: FaqGap | null;
}

export interface FaqDraft {
  courseId: string;
  itemId: string | null;
  question: string;
  answer: string;
  gap: FaqGap | null;
  ticketIds: string[];
}

interface AskedRequest {
  id: string;
  about: Pick<HelpAbout, 'kind' | 'courseId' | 'lessonId'>;
}

/**
 * Checks what the AI answered against what it was sent, and places each draft. A request joins one
 * draft only; a draft stays in one course, and requests about an exam stay with that exam, since
 * their answers may give its right answers away. Anything short of three alike is dropped, and so
 * is what does not fit.
 */
export function readDrafts(groups: DraftGroup[], sent: AskedRequest[]): FaqDraft[] {
  const used = new Set<number>();
  const drafts: FaqDraft[] = [];
  for (const group of groups) {
    const byPlace = new Map<string, number[]>();
    for (const n of new Set(group.requests)) {
      const request = sent[n - 1];
      if (!request || used.has(n)) continue;
      const { kind, courseId, lessonId } = request.about;
      const key = kind === 'LESSON' ? courseId : lessonId;
      byPlace.set(key, [...(byPlace.get(key) ?? []), n]);
    }
    const numbers = [...byPlace.values()].sort((a, b) => b.length - a.length)[0] ?? [];
    const question = clean(group.question);
    if (numbers.length < FAQ_LIMITS.requestsAlike) continue;
    if (!question || question.length > FAQ_LIMITS.question) continue;
    const answer = clean(group.answer ?? '');
    const fits = answer !== '' && answer.length <= FAQ_LIMITS.answer && !group.gap;
    const abouts = numbers.map((n) => sent[n - 1].about);
    const items = new Set(abouts.map((a) => a.lessonId));
    numbers.forEach((n) => used.add(n));
    drafts.push({
      courseId: abouts[0].courseId,
      itemId: items.size === 1 ? abouts[0].lessonId : null,
      question,
      answer: fits ? answer : '',
      gap: fits ? null : (group.gap ?? 'UNSETTLED'),
      ticketIds: numbers.map((n) => sent[n - 1].id),
    });
  }
  return drafts;
}

/** Without the marks of what was taken out, should the AI repeat one. */
export const clean = (text: string) =>
  text
    .replaceAll(HIDDEN.name, '')
    .replaceAll(HIDDEN.contact, '')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

/** Shown to anybody holding the course, unlike what is on an exam or an assignment. */
export const isOpenPlace = (item: Pick<FaqPlace, 'kind'> | null) => !item || item.kind === 'LESSON';
