import type { OrderStep } from '../learning/learning.schemas.js';
import { z } from 'zod';
import { EXAM_LIMITS, type AnswerReveal, type QuestionKind } from './exam.schemas.js';

// Taking an exam (M3.2, D87). The time is kept on the server; answers are saved as they are
// chosen; right answers never reach the device before the teacher's reveal time.

/**
 * Answers that reach the server this long after the time ends still count: a student who lost the
 * connection near the end sends them on reconnecting.
 */
export const ANSWER_GRACE_SECONDS = 60;
export const ESSAY_MAX_CHARS = 5000;

const id = z.uuid('INVALID');

/** One or more answers, each replacing what was saved for its question. */
export const saveAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: id,
        optionIds: z.array(id).max(EXAM_LIMITS.maxOptions).default([]),
        answer: z.boolean().nullable().default(null),
        text: z.string().max(ESSAY_MAX_CHARS, 'TOO_LONG').default(''),
      }),
    )
    .min(1)
    .max(EXAM_LIMITS.questions),
});

/** Whether attempts may start now. */
export type ExamWindowState = 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export interface AttemptSummary {
  id: string;
  number: number;
  startedAt: string;
  /** Null while it is going on. */
  submittedAt: string | null;
  /** Marks of the questions marked so far (all but written answers waiting for the teacher). */
  score: number | null;
  maxScore: number | null;
  /** Written answers waiting for the teacher (M3.3). */
  pendingEssays: number;
  /** Null: no pass mark, still going on, or waiting for the teacher to decide it. */
  passed: boolean | null;
}

/**
 * Marks needed to pass: the pass mark in percent of the total, rounded up (D88). Null without a
 * pass mark.
 */
export function passMark(maxScore: number, passPercent: number | null): number | null {
  return passPercent === null ? null : Math.ceil((maxScore * passPercent) / 100);
}

/**
 * Whether a finished attempt passed: yes once its marks reach the pass mark, no once nothing is
 * left to mark and they fall short, unknown while written answers wait. Null without a pass mark.
 */
export function passState(
  score: number,
  maxScore: number,
  pendingEssays: number,
  passPercent: number | null,
): boolean | null {
  const need = passMark(maxScore, passPercent);
  if (need === null) return null;
  if (score >= need) return true;
  return pendingEssays ? null : false;
}

/** The exam's page for a student, before and between attempts. */
export interface StudentExam {
  id: string;
  title: string;
  instructions: string;
  unitTitle: string;
  course: { id: string; title: string };
  teacher: { slug: string; name: string };
  questionCount: number;
  totalPoints: number;
  durationMinutes: number | null;
  opensAt: string | null;
  closesAt: string | null;
  maxAttempts: number;
  reveal: AnswerReveal;
  passPercent: number | null;
  state: ExamWindowState;
  /** Needs the course first (not a free exam). */
  locked: boolean;
  /** In a course with a fixed order (M3.4): the lesson or exam to finish first, else null. */
  waitsFor: OrderStep | null;
  /** The teacher's team: sees the page, takes the exam in the console's student view. */
  preview: boolean;
  /** Attempts left, and the window open. */
  canStart: boolean;
  /** An attempt going on now, to resume. */
  openAttemptId: string | null;
  /** The student asked to see the right answers (D90): no more attempts. */
  answersSeen: boolean;
  attempts: AttemptSummary[];
  /** The highest mark counts (D87 decision 2). */
  bestScore: number | null;
}

export interface AttemptQuestion {
  id: string;
  kind: QuestionKind;
  body: string;
  imageUrl: string | null;
  points: number;
  /** In this attempt's order; no right answers. */
  options: { id: string; body: string }[];
}

export interface AttemptAnswer {
  questionId: string;
  optionIds: string[];
  answer: boolean | null;
  text: string;
}

/** An attempt going on: its questions in its order, what was saved, and the time. */
export interface AttemptView {
  id: string;
  examId: string;
  number: number;
  title: string;
  /** Null: no time limit (and no closing time). */
  deadlineAt: string | null;
  /** The server's clock, so the device can correct its own. */
  serverNow: string;
  submitted: boolean;
  /** An attempt of a questions assignment (M3.5b): no timer, and it opens again from its page. */
  assignment: boolean;
  questions: AttemptQuestion[];
  answers: AttemptAnswer[];
}

export interface ResultQuestion extends Omit<AttemptQuestion, 'options'> {
  options: { id: string; body: string; isCorrect: boolean }[];
  /** The right answer of a true or false question. */
  answer: boolean | null;
  explanation: string | null;
  mine: AttemptAnswer | null;
  /** Null: a written answer waiting for the teacher. */
  earned: number | null;
  /** The teacher's note on a written answer (M3.3). */
  note: string | null;
}

export interface AttemptResult {
  id: string;
  examId: string;
  title: string;
  number: number;
  submittedAt: string;
  /** The time ran out, or the exam closed, before the student submitted. */
  byTimer: boolean;
  /** An attempt of a questions assignment (M3.5b). */
  assignment: boolean;
  /**
   * A questions assignment before its due time (D90): the mark is not shown yet, and `score`,
   * `passed` and `pendingEssays` are 0 or null.
   */
  scoreHidden: boolean;
  score: number;
  maxScore: number;
  pendingEssays: number;
  passPercent: number | null;
  passed: boolean | null;
  /** Right answers and the review are shown. */
  revealed: boolean;
  /** When they will show (after the exam closes or the due time); null when never or already. */
  revealAt: string | null;
  reveal: AnswerReveal;
  /** The student may ask to see them now (D90). */
  canRequest: boolean;
  /** Attempts the student would give up by asking. */
  attemptsLeft: number;
  /** Only when revealed. */
  questions: ResultQuestion[];
}
