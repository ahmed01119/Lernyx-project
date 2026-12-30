import type { DraftGroup, TalkMessage } from '../domain/faq.js';

/** What is sent to the AI: no names, pictures, marks or account details (D119). */
export interface FaqBrief {
  /** Known to the AI by their place, from 1. */
  requests: { course: string; about: string; talk: TalkMessage[] }[];
  /** Questions already published, drafted or refused, not to be drafted again. */
  known: { course: string; question: string }[];
}

export type FaqOutcome =
  | { state: 'WAITING' }
  | { state: 'DONE'; groups: DraftGroup[]; usage: FaqUsage }
  | { state: 'FAILED'; reason: string; usage: FaqUsage };

export interface FaqUsage {
  inputTokens: number;
  outputTokens: number;
  /** Millionths of a dollar. */
  costMicros: number;
}

/** Refused before it started, so it costs nothing. */
export class FaqNotSent extends Error {}

/**
 * Drafts common questions from answered help requests (M10.1). The answer comes later: the
 * brief is sent, then asked about until it is done.
 */
export interface FaqDrafter {
  readonly model: string;
  /** The most the brief can cost, in millionths of a dollar. */
  ceiling(brief: FaqBrief): number;
  /** The provider's name for it. Throws `FaqNotSent` when it was certainly refused. */
  send(brief: FaqBrief): Promise<string>;
  collect(ref: string): Promise<FaqOutcome>;
}

/** Null when AI is not set up. */
export const FAQ_DRAFTER = Symbol('FAQ_DRAFTER');
