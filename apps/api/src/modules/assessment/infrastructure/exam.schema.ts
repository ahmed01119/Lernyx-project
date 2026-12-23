import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
import { mediaAssets } from '../../content/infrastructure/media.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Assessment (section 8.2, M3, D87). An exam is an outline item (`lessons.kind = 'EXAM'`): its
// title, place, release rules and free preview live there; its settings and questions live here.
// Questions are workspace-owned and joined to exams, ready for a question bank (M9).

export const questionKind = pgEnum('question_kind', ['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'ESSAY']);
export const answerReveal = pgEnum('answer_reveal', ['AFTER_CLOSE', 'AFTER_SUBMIT', 'NEVER']);

/** The settings of one exam, keyed by its outline item. */
export const exams = pgTable(
  'exams',
  {
    lessonId: uuid()
      .primaryKey()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    // Null: no time limit.
    durationMinutes: integer(),
    opensAt: timestamptz(),
    closesAt: timestamptz(),
    maxAttempts: integer().notNull().default(1),
    shuffleQuestions: boolean().notNull().default(false),
    shuffleOptions: boolean().notNull().default(false),
    reveal: answerReveal().notNull().default('AFTER_CLOSE'),
    // Optional pass mark in percent (D88).
    passPercent: integer(),
    // Optional video of the lesson before it (M3.4b, D88): the exam shows after that video.
    afterMediaId: uuid().references(() => mediaAssets.id, { onDelete: 'set null' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    index()
      .on(t.afterMediaId)
      .where(sql`${t.afterMediaId} is not null`),
    check('exams_duration', sql`${t.durationMinutes} between 1 and 300`),
    check('exams_attempts', sql`${t.maxAttempts} between 1 and 10`),
    check('exams_window', sql`${t.closesAt} > ${t.opensAt}`),
    check('exams_pass', sql`${t.passPercent} between 1 and 100`),
  ],
);

/** A question of the workspace. `image_ref` is a picture in the public photo storage. */
export const questions = pgTable(
  'questions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: questionKind().notNull(),
    body: text().notNull(),
    imageRef: text(),
    explanation: text(),
    // The right answer of a TRUE_FALSE question.
    answer: boolean(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.createdByUserId),
    check('questions_answer', sql`(${t.kind} = 'TRUE_FALSE') = (${t.answer} is not null)`),
  ],
);

/** The choices of a SINGLE or MULTIPLE question, in `position` order. */
export const questionOptions = pgTable(
  'question_options',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    questionId: uuid()
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    body: text().notNull(),
    isCorrect: boolean().notNull(),
    position: integer().notNull(),
  },
  (t) => [index().on(t.questionId, t.position), index().on(t.workspaceId)],
);

/** A question placed in an exam, with its points, in `position` order. */
export const examQuestions = pgTable(
  'exam_questions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    examId: uuid()
      .notNull()
      .references(() => exams.lessonId, { onDelete: 'cascade' }),
    questionId: uuid()
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    points: integer().notNull(),
    position: integer().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.examId, t.questionId),
    index().on(t.examId, t.position),
    index().on(t.questionId),
    index().on(t.workspaceId),
    check('exam_questions_points', sql`${t.points} between 1 and 100`),
  ],
);

/**
 * A student's attempt at an exam (M3.2). The question and choice order is fixed when it starts.
 * `deadline_at` is when the time runs out (the duration, or the exam's closing time if sooner);
 * null without either. Only one attempt per student and exam is open at a time.
 */
export const examAttempts = pgTable(
  'exam_attempts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    examId: uuid()
      .notNull()
      .references(() => exams.lessonId, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    number: integer().notNull(),
    questionOrder: uuid().array().notNull(),
    // Question id → choice ids in this attempt's order.
    optionOrder: jsonb().$type<Record<string, string[]>>().notNull(),
    startedAt: timestamptz().notNull().defaultNow(),
    deadlineAt: timestamptz(),
    submittedAt: timestamptz(),
    byTimer: boolean().notNull().default(false),
    // Set on submitting: marks of the questions marked so far, the total, written answers waiting.
    score: integer(),
    maxScore: integer(),
    pendingEssays: integer().notNull().default(0),
    // Times the student left the exam's tab: shown to the teacher, never held against them.
    awayCount: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('exam_attempts_one_open')
      .on(t.examId, t.studentUserId)
      .where(sql`${t.submittedAt} is null`),
    uniqueIndex().on(t.examId, t.studentUserId, t.number),
    index().on(t.studentUserId),
    index().on(t.workspaceId),
    check('exam_attempts_scored', sql`(${t.submittedAt} is null) = (${t.score} is null)`),
  ],
);

/** A saved answer of an attempt, one per question; replaced while the attempt is open. */
export const attemptAnswers = pgTable(
  'attempt_answers',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    attemptId: uuid()
      .notNull()
      .references(() => examAttempts.id, { onDelete: 'cascade' }),
    // No foreign key: an answer outlives a question the teacher removes later.
    questionId: uuid().notNull(),
    optionIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    answer: boolean(),
    text: text(),
    // Null until marked; written answers wait for the teacher (M3.3).
    earned: integer(),
    gradedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    gradedAt: timestamptz(),
    // The teacher's note on a written answer (M3.3a).
    note: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex().on(t.attemptId, t.questionId),
    // The marking queue: answers still waiting.
    index('attempt_answers_waiting')
      .on(t.workspaceId, t.createdAt)
      .where(sql`${t.earned} is null`),
    index().on(t.workspaceId),
    index().on(t.gradedByUserId),
  ],
);

export type ExamRow = typeof exams.$inferSelect;
export type ExamAttemptRow = typeof examAttempts.$inferSelect;
export type AttemptAnswerRow = typeof attemptAnswers.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type QuestionOptionRow = typeof questionOptions.$inferSelect;
export type ExamQuestionRow = typeof examQuestions.$inferSelect;
