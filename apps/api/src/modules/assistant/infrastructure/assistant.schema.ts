import { ASSISTANT_CONCERNS, ASSISTANT_OUTCOMES, ASSISTANT_REPORTS } from '@edu/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { courses, lessons } from '../../content/infrastructure/content.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { tickets } from '../../support/infrastructure/support.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/** Students the owner stopped the assistant for (M10.4a, D122). Deleted when it is given back. */
export const assistantStops = pgTable(
  'assistant_stops',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    byUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.studentUserId] }),
    index().on(t.studentUserId),
    index().on(t.byUserId),
  ],
);

export const assistantConcern = pgEnum('assistant_concern', ASSISTANT_CONCERNS);
export const assistantOutcome = pgEnum('assistant_outcome', ASSISTANT_OUTCOMES);
export const assistantReport = pgEnum('assistant_report', ASSISTANT_REPORTS);

/**
 * A student's conversation about one lesson (M10.4b). Deleted by the worker: after 90 days, or
 * once the parent turns the assistant off; one with a `concern` a year after it closed, whatever
 * happens to the lesson, so the titles are kept here.
 */
export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    courseId: uuid().references(() => courses.id, { onDelete: 'set null' }),
    lessonId: uuid().references(() => lessons.id, { onDelete: 'set null' }),
    courseTitle: text().notNull(),
    lessonTitle: text().notNull(),
    questionCount: integer().notNull().default(0),
    concern: assistantConcern(),
    closedAt: timestamptz(),
    // Kept from the owner and the team (D123), by RLS too: only Lernova and the student see it.
    held: boolean().notNull().default(false),
    lastAt: timestamptz().notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index('assistant_conversations_team').on(t.workspaceId, t.lastAt.desc()),
    index('assistant_conversations_concern')
      .on(t.workspaceId, t.lastAt.desc())
      .where(sql`${t.concern} is not null`),
    index('assistant_conversations_student').on(t.studentUserId, t.lessonId, t.id.desc()),
    index().on(t.courseId),
    index().on(t.lessonId),
    index().on(t.createdAt),
    check('assistant_conversations_closed', sql`(${t.concern} is null) = (${t.closedAt} is null)`),
    check('assistant_conversations_held', sql`not ${t.held} or ${t.concern} is not null`),
  ],
);

/** A question and what came back. `answer` and `added` were written by AI; ours are not kept. */
export const assistantQuestions = pgTable(
  'assistant_questions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    conversationId: uuid()
      .notNull()
      .references(() => assistantConversations.id, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    body: text().notNull(),
    outcome: assistantOutcome().notNull(),
    answer: text().notNull().default(''),
    added: text().notNull().default(''),
    // Worded like a question whose answer the student may not see yet.
    examLike: boolean().notNull().default(false),
    reported: assistantReport(),
    ticketId: uuid().references(() => tickets.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.conversationId, t.id),
    index('assistant_questions_day').on(t.studentUserId, t.createdAt),
    index('assistant_questions_reported')
      .on(t.workspaceId, t.conversationId)
      .where(sql`${t.reported} is not null`),
    index().on(t.workspaceId),
    index('assistant_questions_ticket')
      .on(t.ticketId)
      .where(sql`${t.ticketId} is not null`),
    check(
      'assistant_questions_answered',
      sql`(${t.outcome} = 'ANSWERED') = (${t.answer} <> '' or ${t.added} <> '')`,
    ),
  ],
);

/**
 * What Lernova did about a conversation closed for safety (D123). No row: it is new. A table of its
 * own that no workspace can read, as the note may be about the owner.
 */
export const assistantCases = pgTable(
  'assistant_cases',
  {
    conversationId: uuid()
      .primaryKey()
      .references(() => assistantConversations.id, { onDelete: 'cascade' }),
    note: text().notNull(),
    handledAt: timestamptz().notNull().defaultNow(),
    handledByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [index().on(t.handledByUserId)],
);

export type AssistantCaseRow = typeof assistantCases.$inferSelect;
export type AssistantConversationRow = typeof assistantConversations.$inferSelect;
export type AssistantQuestionRow = typeof assistantQuestions.$inferSelect;
