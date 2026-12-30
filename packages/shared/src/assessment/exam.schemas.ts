import { z } from 'zod';
import type { LessonOutline } from '../content/content.schemas.js';

// Exams (M3.1, D87): an exam is an item of a course outline, next to the lessons, and shares their
// order, release rules and free preview. This file holds the teacher's side: settings and questions.

export const QUESTION_KINDS = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'ESSAY'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** When students see the right answers (D87 decision 3: after the exam closes by default). */
/**
 * When a student sees the right answers (D87 decision 3, changed by D90): when they ask, after
 * which they take the exam no more (the default); after the exam closes; or never.
 */
export const ANSWER_REVEALS = ['ON_REQUEST', 'AFTER_CLOSE', 'NEVER'] as const;
export type AnswerReveal = (typeof ANSWER_REVEALS)[number];

export const EXAM_LIMITS = {
  questions: 200,
  minOptions: 2,
  maxOptions: 6,
  points: 100,
  durationMinutes: 300,
  attempts: 10,
  body: 2000,
  option: 500,
  explanation: 2000,
} as const;

/** A question's picture: the file sent may be large, the copy kept is a small WebP. */
export const QUESTION_IMAGE_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
export const QUESTION_IMAGE_MAX_PX = 1600;

const id = z.uuid('INVALID');
const when = z.iso.datetime({ offset: true, error: 'INVALID' });

/** Everything about an exam except its questions. `version` is the one the client last read. */
export const examSettingsSchema = z
  .object({
    version: z.number().int().min(1),
    title: z.string().trim().min(2, 'TOO_SHORT').max(120, 'TOO_LONG'),
    instructions: z.string().trim().max(2000, 'TOO_LONG'),
    /** Null: no time limit. */
    durationMinutes: z
      .number()
      .int()
      .min(1, 'INVALID')
      .max(EXAM_LIMITS.durationMinutes, 'INVALID')
      .nullable(),
    /** Optional window: before it opens and after it closes, nobody starts an attempt. */
    opensAt: when.nullable(),
    closesAt: when.nullable(),
    maxAttempts: z.number().int().min(1, 'INVALID').max(EXAM_LIMITS.attempts, 'INVALID'),
    shuffleQuestions: z.boolean(),
    shuffleOptions: z.boolean(),
    reveal: z.enum(ANSWER_REVEALS, 'INVALID'),
    /** Optional pass mark in percent of the total (D88); null: submitting is enough. */
    passPercent: z.number().int().min(1, 'INVALID').max(100, 'INVALID').nullable().default(null),
    /**
     * Optional video of the lesson before the exam (D88): the exam shows in that lesson after it,
     * and with a fixed order the lesson's later videos wait for it. Null: after the whole lesson.
     */
    afterMediaId: z.uuid('INVALID').nullable().default(null),
  })
  .refine((v) => !v.opensAt || !v.closesAt || new Date(v.closesAt) > new Date(v.opensAt), {
    path: ['closesAt'],
    message: 'BEFORE_OPEN',
  });

const optionSchema = z.object({
  body: z.string().trim().min(1, 'REQUIRED').max(EXAM_LIMITS.option, 'TOO_LONG'),
  isCorrect: z.boolean(),
});

/**
 * One question, written whole each time (its options are replaced). Choice questions carry 2 to 6
 * options: one right answer for SINGLE, at least one for MULTIPLE. TRUE_FALSE carries `answer`;
 * ESSAY carries neither and is marked by the teacher (M3.3).
 */
export const questionSchema = z
  .object({
    kind: z.enum(QUESTION_KINDS, 'INVALID'),
    body: z.string().trim().min(1, 'REQUIRED').max(EXAM_LIMITS.body, 'TOO_LONG'),
    points: z.number().int().min(1, 'INVALID').max(EXAM_LIMITS.points, 'INVALID'),
    /** Shown with the right answer; for an essay, the model answer the teacher marks against. */
    explanation: z.string().trim().max(EXAM_LIMITS.explanation, 'TOO_LONG').default(''),
    options: z.array(optionSchema).max(EXAM_LIMITS.maxOptions, 'TOO_MANY').default([]),
    answer: z.boolean().nullable().default(null),
  })
  .superRefine((q, ctx) => {
    const choice = q.kind === 'SINGLE' || q.kind === 'MULTIPLE';
    if (choice) {
      if (q.options.length < EXAM_LIMITS.minOptions) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'TOO_FEW' });
      }
      const right = q.options.filter((o) => o.isCorrect).length;
      if (q.kind === 'SINGLE' && right !== 1) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'ONE_CORRECT' });
      }
      if (q.kind === 'MULTIPLE' && right === 0) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'NO_CORRECT' });
      }
    } else if (q.options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'INVALID' });
    }
    if ((q.kind === 'TRUE_FALSE') !== (q.answer !== null)) {
      ctx.addIssue({ code: 'custom', path: ['answer'], message: 'REQUIRED' });
    }
  });

/** The whole order of an exam's questions; it must list exactly its current questions. */
export const questionOrderSchema = z.object({
  questionIds: z.array(id).max(EXAM_LIMITS.questions),
});

// ---- Responses ----

/** What the course outline shows of an exam. */
export interface ExamOutlineInfo {
  questionCount: number;
  totalPoints: number;
  durationMinutes: number | null;
  /** The video it follows (M3.4b), when tied to one of the lesson before it; else null. */
  afterMediaId: string | null;
}

/** A video the exam may follow: one of the lesson just before it in the unit (M3.4b). */
export interface ExamVideoChoice {
  id: string;
  fileName: string;
  /** 1-based place among the lesson's videos. */
  part: number;
}

export interface ExamOption {
  id: string;
  body: string;
  isCorrect: boolean;
}

export interface ExamQuestion {
  id: string;
  kind: QuestionKind;
  body: string;
  imageUrl: string | null;
  points: number;
  explanation: string | null;
  /** The right answer of a TRUE_FALSE question; null for the other kinds. */
  answer: boolean | null;
  options: ExamOption[];
  /** The bank question it was copied from or saved as (M9.1), while that is still there. */
  bankQuestionId: string | null;
}

/** The teacher's whole exam. Its id is the outline item's id. */
export interface ExamDetail {
  id: string;
  courseId: string;
  courseTitle: string;
  gradeLevelId: string;
  subjectId: string;
  unitTitle: string;
  /** The outline item: title, release rules and free preview (edited like a lesson's). */
  item: LessonOutline;
  instructions: string;
  durationMinutes: number | null;
  opensAt: string | null;
  closesAt: string | null;
  maxAttempts: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  reveal: AnswerReveal;
  passPercent: number | null;
  /** The video it follows (M3.4b); null: after the whole lesson. */
  afterMediaId: string | null;
  /** The lesson just before it in the unit and its ready videos; null when an exam has none. */
  videoChoices: { lessonTitle: string; videos: ExamVideoChoice[] } | null;
  version: number;
  totalPoints: number;
  /** Attempts students have finished (M3.2): changing questions does not re-mark them. */
  attemptCount: number;
  questions: ExamQuestion[];
}
