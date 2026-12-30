import { z } from 'zod';
import { EXAM_LIMITS, type ExamQuestion, QUESTION_KINDS, questionSchema } from './exam.schemas.js';

// The question bank (M9.1, D116): the teacher's own questions, kept apart from any exam. Putting
// one in an exam makes a copy, so exams students have taken never change with the bank.

export const BANK_PAGE_SIZE = 20;
export const BANK_TOPIC_MAX = 80;

export const QUESTION_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];

const id = z.uuid('INVALID');

/** Where a question sits in the bank. The topic is free text; one topic is always spelled one way. */
const topic = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().max(BANK_TOPIC_MAX, 'TOO_LONG'))
  .default('');
const difficulty = z.enum(QUESTION_DIFFICULTIES, 'INVALID').nullable().default(null);

/** A bank question, written whole each time like an exam's; its points are what an exam starts with. */
export const bankQuestionSchema = questionSchema.and(
  z.object({ gradeLevelId: id, subjectId: id, topic, difficulty }),
);

/** Keeps an exam's question in the bank too; the grade and subject are the course's. */
export const saveToBankSchema = z.object({ topic, difficulty });

/** Copies bank questions to the end of an exam, in this order. */
export const addFromBankSchema = z.object({
  questionIds: z.array(id).min(1, 'REQUIRED').max(EXAM_LIMITS.questions, 'TOO_MANY'),
});

export const bankQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(QUESTION_KINDS, 'INVALID').optional(),
  gradeLevelId: id.optional(),
  subjectId: id.optional(),
  topic: z.string().trim().max(BANK_TOPIC_MAX).optional(),
  difficulty: z.enum(QUESTION_DIFFICULTIES, 'INVALID').optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

// ---- Responses ----

export interface BankQuestion extends Omit<ExamQuestion, 'bankQuestionId'> {
  gradeLevelId: string;
  subjectId: string;
  topic: string | null;
  difficulty: QuestionDifficulty | null;
  /** Exams and assignments that hold a copy of it. */
  usedIn: number;
  /** Begun as a draft written with AI (M10.3a). */
  fromAi: boolean;
}

export interface BankPage {
  items: BankQuestion[];
  total: number;
  page: number;
  pageSize: number;
  /** Topics in use for the grade and subject asked for, by name. */
  topics: string[];
}
