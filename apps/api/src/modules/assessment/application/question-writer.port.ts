import type { AiCost } from '../../ai/application/ai-cost.js';
import type { DraftRequest, RawQuestion } from '../domain/question-drafts.js';

/** What is sent to have questions written (D121): nothing about students or the team. */
export interface QuestionBrief extends Pick<
  DraftRequest,
  'topic' | 'difficulty' | 'kind' | 'count' | 'language' | 'text'
> {
  system: string;
  grade: string;
  subject: string;
  /** Questions the teacher has on it, not to be written again. */
  known: string[];
}

export type QuestionsOutcome =
  | { state: 'DONE'; questions: RawQuestion[]; usage: AiCost }
  | { state: 'FAILED'; reason: string; usage: AiCost };

/** Writes questions for the bank (M10.3a). Somebody waits for the answer. */
export interface QuestionWriter {
  readonly model: string;
  /** The most the brief can cost, in millionths of a dollar. */
  ceiling(brief: QuestionBrief): number;
  /** Throws `AiNotSent` when it was certainly refused. */
  write(brief: QuestionBrief): Promise<QuestionsOutcome>;
}

/** Null when AI is not set up. */
export const QUESTION_WRITER = Symbol('QUESTION_WRITER');
