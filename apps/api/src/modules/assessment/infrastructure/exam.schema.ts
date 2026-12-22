import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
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
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId),
    check('exams_duration', sql`${t.durationMinutes} between 1 and 300`),
    check('exams_attempts', sql`${t.maxAttempts} between 1 and 10`),
    check('exams_window', sql`${t.closesAt} > ${t.opensAt}`),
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

export type ExamRow = typeof exams.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type QuestionOptionRow = typeof questionOptions.$inferSelect;
export type ExamQuestionRow = typeof examQuestions.$inferSelect;
