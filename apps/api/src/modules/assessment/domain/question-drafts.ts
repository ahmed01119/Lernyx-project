import { type draftQuestionsSchema, questionSchema } from '@edu/shared';
import type { z } from 'zod';

export type DraftedQuestion = z.output<typeof questionSchema>;
export type DraftRequest = z.output<typeof draftQuestionsSchema>;

/** A question as AI answers with it. */
export interface RawQuestion {
  body: string;
  options: { body: string; isCorrect: boolean }[];
  answer: boolean | null;
  explanation: string;
}

/** Wordings told apart without spaces, punctuation (not in 1.5), letter case and vowel marks. */
const same = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640\s،؛;:!?؟"'«»]|(?<!\d)[.,]|[.,](?!\d)/g, '');

/**
 * The questions that can be shown to the teacher: each fits the bank's own rules, says why its
 * answer is right, and repeats neither another nor one they have. The choices are shuffled, since
 * a model tends to put the right one in the same place. Whether the answer is in fact right is
 * for the teacher to see.
 */
export function usableDrafts(
  raw: RawQuestion[],
  { kind, count, points }: Pick<DraftRequest, 'kind' | 'count' | 'points'>,
  known: string[],
  random: () => number = Math.random,
): DraftedQuestion[] {
  const seen = new Set(known.map(same));
  const usable: DraftedQuestion[] = [];
  for (const q of raw) {
    const choice = kind === 'SINGLE' || kind === 'MULTIPLE';
    const read = questionSchema.safeParse({
      kind,
      body: q.body,
      points,
      explanation: q.explanation,
      options: choice ? shuffled(q.options, random) : [],
      answer: kind === 'TRUE_FALSE' ? q.answer : null,
    });
    if (!read.success || !read.data.explanation) continue;
    const { body, options } = read.data;
    // Compared as written: x and X, or 1.5 and 15, are different choices.
    if (new Set(options.map((o) => o.body)).size < options.length) continue;
    if (seen.has(same(body))) continue;
    seen.add(same(body));
    usable.push(read.data);
  }
  return usable.slice(0, count);
}

function shuffled<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
