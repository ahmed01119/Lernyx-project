import { z } from 'zod';
import { BANK_TOPIC_MAX, type BankQuestion, QUESTION_DIFFICULTIES } from './bank.schemas.js';
import { EXAM_LIMITS, QUESTION_KINDS } from './exam.schemas.js';

// Questions drafted with AI for the bank (M10.3a, D121). A draft is only its member's to see, and
// is no question of the bank's until they accept it, one by one.

export const QUESTION_DRAFT_LIMITS = {
  /** In one request. */
  count: 10,
  /** Letters of the text to draw from. */
  text: 8000,
  /** Requests of one workspace in a month. */
  perMonth: 30,
  /** Drafts a member may have waiting: they are to be read, not collected. */
  waiting: 40,
  keptDays: 7,
} as const;

/** What the questions are written in, whatever the page's language. */
export const DRAFT_LANGUAGES = ['ar', 'en', 'fr', 'de'] as const;
export type DraftLanguage = (typeof DRAFT_LANGUAGES)[number];

const id = z.uuid('INVALID');

export const draftQuestionsSchema = z
  .object({
    gradeLevelId: id,
    subjectId: id,
    topic: z
      .string()
      .transform((s) => s.trim().replace(/\s+/g, ' '))
      .pipe(z.string().max(BANK_TOPIC_MAX, 'TOO_LONG')),
    difficulty: z.enum(QUESTION_DIFFICULTIES, 'INVALID').nullable(),
    kind: z.enum(QUESTION_KINDS, 'INVALID'),
    count: z.number().int().min(1, 'INVALID').max(QUESTION_DRAFT_LIMITS.count, 'INVALID'),
    points: z.number().int().min(1, 'INVALID').max(EXAM_LIMITS.points, 'INVALID'),
    language: z.enum(DRAFT_LANGUAGES, 'INVALID'),
    /** The questions are drawn from it alone; empty: from the topic. */
    text: z.string().trim().max(QUESTION_DRAFT_LIMITS.text, 'TOO_LONG').default(''),
  })
  .refine((v) => v.topic || v.text, { path: ['topic'], message: 'REQUIRED' });

export const questionDraftsSwitchSchema = z.object({ enabled: z.boolean() });

// ---- Responses ----

/** A question not in the bank yet. Its explanation says why the answer is right. */
export type QuestionDraft = Omit<BankQuestion, 'usedIn' | 'fromAi'>;

export interface QuestionDrafts {
  /** Newest first. */
  items: QuestionDraft[];
  ai: {
    /** The platform has AI set up. */
    available: boolean;
    /** The owner turned it on. */
    enabled: boolean;
    /** Requests left this month for the workspace. */
    left: number;
  };
}

export interface DraftedQuestions extends QuestionDrafts {
  /** How many came of those asked for: fewer when some could not be used. */
  made: number;
}
