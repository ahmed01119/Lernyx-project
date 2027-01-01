import type { AssistantConcern, AssistantWho } from '@edu/shared';
import type { AiCost } from '../../ai/application/ai-cost.js';

/** What is sent to explain a lesson (D122), without who anybody is. */
export interface LessonBrief {
  course: string;
  lesson: string;
  /** What the team wrote to explain from. */
  text: string;
  /** Published common questions of the course and the lesson. */
  questions: { question: string; answer: string }[];
  /** The conversation so far, oldest first; `answer` is empty where nothing was explained. */
  talk: { question: string; answer: string }[];
  /** What the student asks now. */
  asked: string;
  /** It, or something before it, is worded like a question whose answer they may not see yet. */
  examLike: boolean;
}

/** CONCERN comes with no words: the student sees ours. */
export type LessonReply =
  | { about: 'LESSON'; answer: string; added: string }
  | { about: 'OFF_TOPIC' | 'TEAM' }
  | { about: 'CONCERN'; concern: AssistantConcern; who: AssistantWho };

export type LessonOutcome =
  | { state: 'DONE'; reply: LessonReply; usage: AiCost }
  | { state: 'FAILED'; reason: string; usage: AiCost };

/** Checks a student's message, then explains (M10.4b). The student waits for it. */
export interface LessonExplainer {
  readonly model: string;
  /** The most the brief can cost, in millionths of a dollar. */
  ceiling(brief: LessonBrief): number;
  /** Throws `AiNotSent` when it was certainly refused. */
  explain(brief: LessonBrief): Promise<LessonOutcome>;
}

/** Null when AI is not set up. */
export const LESSON_EXPLAINER = Symbol('LESSON_EXPLAINER');
