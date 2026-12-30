import type { AiCost } from '../../ai/application/ai-cost.js';
import type { TalkMessage } from '../domain/faq.js';

interface Described {
  title: string;
  description: string;
}

/** What is sent to have a reply drafted (D121), without who anybody is. */
export interface ReplyBrief {
  course: Described;
  /** The lesson, exam or assignment the request is about. */
  about: Described & { kind: 'LESSON' | 'EXAM' | 'QUESTION' };
  /** The latest messages, oldest first. */
  talk: TalkMessage[];
  /** One of the student's messages has a picture. */
  picture: boolean;
  /** Published common questions of the course. */
  questions: { question: string; answer: string }[];
  /** The team's saved replies. */
  saved: { title: string; body: string }[];
}

export type ReplyOutcome =
  | { state: 'DONE'; reply: string; ownKnowledge: boolean; usage: AiCost }
  | { state: 'FAILED'; reason: string; usage: AiCost };

/** Drafts an answer to a help request (M10.3b). Somebody waits for it. */
export interface ReplyWriter {
  readonly model: string;
  /** The most the brief can cost, in millionths of a dollar. */
  ceiling(brief: ReplyBrief): number;
  /** Throws `AiNotSent` when it was certainly refused. */
  write(brief: ReplyBrief): Promise<ReplyOutcome>;
}

/** Null when AI is not set up. */
export const REPLY_WRITER = Symbol('REPLY_WRITER');
