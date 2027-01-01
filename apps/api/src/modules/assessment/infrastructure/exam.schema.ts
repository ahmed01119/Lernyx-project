import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import type { DraftedQuestion } from '../domain/question-drafts.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Assessment (section 8.2, M3, D87). An exam is an outline item (`lessons.kind = 'EXAM'`): its
// title, place, release rules and free preview live there; its settings and questions live here.
// Questions are workspace-owned and joined to an exam, or to the question bank (M9.1).

export const questionKind = pgEnum('question_kind', ['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'ESSAY']);
export const questionDifficulty = pgEnum('question_difficulty', ['EASY', 'MEDIUM', 'HARD']);
// ON_REQUEST took the place of AFTER_SUBMIT (D90).
export const answerReveal = pgEnum('answer_reveal', ['ON_REQUEST', 'AFTER_CLOSE', 'NEVER']);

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
    reveal: answerReveal().notNull().default('ON_REQUEST'),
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
    // On an exam's question: the bank question it was copied from or saved as (M9.1).
    bankQuestionId: uuid().references((): AnyPgColumn => questions.id, { onDelete: 'set null' }),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.createdByUserId),
    index().on(t.bankQuestionId),
    check('questions_answer', sql`(${t.kind} = 'TRUE_FALSE') = (${t.answer} is not null)`),
  ],
);

/**
 * A question kept in the bank (M9.1, D116). It is in no exam: an exam gets a copy, whose
 * `questions.bank_question_id` points back here. The points are what a copy starts with.
 */
export const bankQuestions = pgTable(
  'bank_questions',
  {
    questionId: uuid()
      .primaryKey()
      .references(() => questions.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'restrict' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    topic: text(),
    difficulty: questionDifficulty(),
    points: integer().notNull(),
    // Begun as a draft written with AI (M10.3a).
    fromAi: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId, t.questionId.desc()),
    index().on(t.gradeLevelId),
    index().on(t.subjectId),
    check('bank_questions_points', sql`${t.points} between 1 and 100`),
  ],
);

/**
 * A question AI wrote for a member (M10.3a, D121), until they accept or dismiss it, or a week
 * passes. Row-level security keeps it to them.
 */
export const questionDrafts = pgTable(
  'question_drafts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'restrict' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    topic: text(),
    difficulty: questionDifficulty(),
    question: jsonb().$type<DraftedQuestion>().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.createdByUserId, t.id.desc()),
    index().on(t.createdByUserId),
    index().on(t.gradeLevelId),
    index().on(t.subjectId),
    index().on(t.createdAt),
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
    // The student asked to see the right answers (D90): they start the exam no more.
    answersSeenAt: timestamptz(),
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

export const assignmentType = pgEnum('assignment_type', ['UPLOAD', 'QUESTIONS']);

/**
 * The settings of one assignment (M3.5, D89), keyed by its outline item
 * (`lessons.kind = 'ASSIGNMENT'`). Without a due time nothing is late.
 */
export const assignments = pgTable(
  'assignments',
  {
    lessonId: uuid()
      .primaryKey()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    type: assignmentType().notNull().default('UPLOAD'),
    maxScore: integer().notNull().default(10),
    dueAt: timestamptz(),
    // After the due time: taken and marked late, or refused (D87 decision 8).
    acceptLate: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    check('assignments_score', sql`${t.maxScore} between 1 and 1000`),
  ],
);

/**
 * A student's hand-in (M3.5a): one per student and assignment, sent again (its files replaced)
 * until the teacher marks it. `late` says whether the last send came after the due time.
 */
export const handIns = pgTable(
  'hand_ins',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    assignmentId: uuid()
      .notNull()
      .references(() => assignments.lessonId, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    submittedAt: timestamptz().notNull(),
    late: boolean().notNull(),
    sends: integer().notNull().default(1),
    // Null until marked.
    score: integer(),
    note: text(),
    markedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    markedAt: timestamptz(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex().on(t.assignmentId, t.studentUserId),
    // The marking queue: hand-ins still waiting.
    index('hand_ins_waiting')
      .on(t.workspaceId, t.submittedAt)
      .where(sql`${t.markedAt} is null`),
    index().on(t.workspaceId),
    index().on(t.studentUserId),
    index().on(t.markedByUserId),
    check('hand_ins_marked', sql`(${t.markedAt} is null) = (${t.score} is null)`),
  ],
);

/** The files of a hand-in, in `position` order; their bytes are lesson-media files (D87 decision 7). */
export const handInFiles = pgTable(
  'hand_in_files',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    handInId: uuid()
      .notNull()
      .references(() => handIns.id, { onDelete: 'cascade' }),
    mediaAssetId: uuid()
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    position: integer().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.mediaAssetId),
    index().on(t.handInId, t.position),
    index().on(t.workspaceId),
  ],
);

/**
 * More attempts at an exam for one student (M4.4b, D94), with a reason and, when the exam has
 * closed, a closing time of their own. A student's grants add up; the latest own closing time
 * counts. Written once, never changed.
 */
export const extraAttempts = pgTable(
  'extra_attempts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    examId: uuid()
      .notNull()
      .references(() => exams.lessonId, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    attempts: integer().notNull(),
    closesAt: timestamptz(),
    reason: text().notNull(),
    grantedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.examId, t.studentUserId),
    index().on(t.workspaceId, t.studentUserId),
    index().on(t.studentUserId),
    index().on(t.grantedByUserId),
    check('extra_attempts_count', sql`${t.attempts} between 1 and 5`),
    check('extra_attempts_reason', sql`char_length(${t.reason}) between 1 and 300`),
  ],
);

export type ExamRow = typeof exams.$inferSelect;
export type ExamAttemptRow = typeof examAttempts.$inferSelect;
export type AttemptAnswerRow = typeof attemptAnswers.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type QuestionOptionRow = typeof questionOptions.$inferSelect;
export type ExamQuestionRow = typeof examQuestions.$inferSelect;
export type AssignmentRow = typeof assignments.$inferSelect;
export type HandInRow = typeof handIns.$inferSelect;
export type HandInFileRow = typeof handInFiles.$inferSelect;
export type ExtraAttemptRow = typeof extraAttempts.$inferSelect;
export type QuestionDraftRow = typeof questionDrafts.$inferSelect;
