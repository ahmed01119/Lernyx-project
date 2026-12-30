import type { Locale, PerformanceFacts } from '@edu/shared';
import type { AiCost } from '../../ai/application/ai-cost.js';
import type { SummaryWords } from '../domain/performance.js';

/** What is sent: the facts of one course, without who the student is (D120). */
export interface SummaryBrief {
  locale: Locale;
  course: string;
  /** Cairo's date, to tell how long ago things were. */
  today: string;
  facts: PerformanceFacts;
}

/** The brief as sent: the numbers in it are the only ones the summary may use. */
export const factsText = ({ course, today, facts }: SummaryBrief): string =>
  JSON.stringify({
    course,
    today,
    ...facts,
    // Our own ids say nothing to the model.
    marks: facts.marks.map(({ itemId: _, at, ...m }) => ({ ...m, date: at.slice(0, 10) })),
    marksCount: facts.marks.length,
    missedCount: facts.missed.length,
    lastWatchedAt: facts.lastWatchedAt?.slice(0, 10) ?? null,
  });

export type SummaryOutcome =
  | { state: 'DONE'; words: SummaryWords; usage: AiCost }
  | { state: 'FAILED'; reason: string; usage: AiCost };

/** Puts a student's facts into words (M10.2). Somebody waits for the answer. */
export interface SummaryWriter {
  readonly model: string;
  /** The most the brief can cost, in millionths of a dollar. */
  ceiling(brief: SummaryBrief): number;
  /** Throws `AiNotSent` when it was certainly refused. */
  write(brief: SummaryBrief): Promise<SummaryOutcome>;
}

/** Null when AI is not set up. */
export const SUMMARY_WRITER = Symbol('SUMMARY_WRITER');
