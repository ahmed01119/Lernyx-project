import { z } from 'zod';
import type { HelpRequestSummary } from './help.schemas.js';

// Common questions (M10.1, D119): questions with ready answers on a course or one of its items.
// The team writes them, or, once the owner turns it on, AI drafts them from answered help
// requests. Students only ever see what the team published.

export const FAQ_LIMITS = {
  question: 300,
  answer: 2000,
  /** Kept by one teacher or center, drafts included. */
  perWorkspace: 500,
  /** Newly answered requests needed before AI drafts again. */
  requestsToDraft: 20,
  /** Requests asking the same thing before AI drafts a question. */
  requestsAlike: 3,
} as const;

export const FAQ_PAGE_SIZE = 20;

/** DISMISSED: a draft the team refused; kept so that AI does not draft it again. */
export const FAQ_STATUSES = ['DRAFT', 'PUBLISHED', 'DISMISSED'] as const;
export type FaqStatus = (typeof FAQ_STATUSES)[number];

/** Why AI left the answer empty: the team's answers disagree, or none of them settles it. */
export const FAQ_GAPS = ['CONFLICT', 'UNSETTLED'] as const;
export type FaqGap = (typeof FAQ_GAPS)[number];

/** An item of the course a question may be put on. */
export interface FaqPlace {
  id: string;
  title: string;
  kind: 'LESSON' | 'EXAM' | 'ASSIGNMENT';
}

export interface Faq {
  id: string;
  version: number;
  status: FaqStatus;
  question: string;
  /** Empty only on a draft. */
  answer: string;
  course: { id: string; title: string };
  /**
   * Null: the whole course. On an exam or an assignment, students see it only with their result,
   * once right answers show.
   */
  item: FaqPlace | null;
  /** Drafted by AI from help requests. */
  byAi: boolean;
  gap: FaqGap | null;
  /** The help requests behind a draft made by AI. */
  requests: number;
  updatedAt: string;
}

export interface FaqPage {
  data: Faq[];
  total: number;
  page: number;
  pageSize: number;
  counts: { DRAFT: number; PUBLISHED: number };
}

/** Drafting with AI, for the owner's switch. */
export interface FaqAi {
  /** False when Lernova has no AI set up: the switch is not shown. */
  available: boolean;
  enabled: boolean;
  /** Answered requests AI has not read yet. */
  waiting: number;
  /** The latest run; null before the first. */
  last: {
    state: 'RUNNING' | 'DONE' | 'FAILED';
    at: string;
    requests: number;
    drafts: number;
  } | null;
}

/** A published question as students see it. */
export interface StudentFaq {
  id: string;
  question: string;
  answer: string;
  /** The item it is on; null for the whole course. */
  item: { id: string; title: string } | null;
}

export type FaqRequests = HelpRequestSummary[];

const id = z.uuid('INVALID');
const content = {
  itemId: id.nullable(),
  question: z.string().trim().min(1, 'REQUIRED').max(FAQ_LIMITS.question, 'TOO_LONG'),
  answer: z.string().trim().max(FAQ_LIMITS.answer, 'TOO_LONG'),
  /** Published at once, or kept (or put back) as a draft. */
  publish: z.boolean(),
};
const answered = (v: { answer: string; publish: boolean }) => !v.publish || v.answer !== '';
const needsAnswer = { path: ['answer'], error: 'REQUIRED' };

export const createFaqSchema = z.object({ courseId: id, ...content }).refine(answered, needsAnswer);
export type CreateFaq = z.infer<typeof createFaqSchema>;

export const updateFaqSchema = z
  .object({ version: z.number().int().min(1), ...content })
  .refine(answered, needsAnswer);
export type UpdateFaq = z.infer<typeof updateFaqSchema>;

export const faqListSchema = z.object({
  status: z.enum(['DRAFT', 'PUBLISHED']).default('PUBLISHED'),
  courseId: id.optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const faqAiSchema = z.object({ enabled: z.boolean() });

/** Where the student stands: a course, a lesson, or their finished exam. Exactly one. */
export const studentFaqSchema = z
  .object({ courseId: id.optional(), lessonId: id.optional(), attemptId: id.optional() })
  .refine((v) => Object.values(v).filter(Boolean).length === 1, { error: 'INVALID' });
export type StudentFaqQuery = z.infer<typeof studentFaqSchema>;
