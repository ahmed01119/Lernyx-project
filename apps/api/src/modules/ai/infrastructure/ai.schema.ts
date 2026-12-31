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
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * FAQ: common questions (M10.1). SUMMARY: a student's performance in words (M10.2). QUESTIONS:
 * drafts for the question bank (M10.3a). REPLIES: drafts of answers to help requests (M10.3b).
 * ASSISTANT: lessons explained to students (M10.4).
 */
export const aiFeature = pgEnum('ai_feature', [
  'FAQ',
  'SUMMARY',
  'QUESTIONS',
  'REPLIES',
  'ASSISTANT',
]);
export const aiRunState = pgEnum('ai_run_state', ['SENDING', 'SENT', 'DONE', 'FAILED']);

/** The owner's switches for AI (D119 to D122), one for each use. No row: nothing is sent. */
export const aiSettings = pgTable(
  'ai_settings',
  {
    workspaceId: workspaceId()
      .primaryKey()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    faqDrafts: boolean().notNull().default(false),
    studentSummaries: boolean().notNull().default(false),
    questionDrafts: boolean().notNull().default(false),
    replyDrafts: boolean().notNull().default(false),
    studentAssistant: boolean().notNull().default(false),
    changedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [index().on(t.changedByUserId)],
);

/**
 * Every request made to an AI provider and what it cost (M10). While it is open the cost is the
 * most it can come to, so the monthly limit also counts what is under way.
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    feature: aiFeature().notNull(),
    // What it is about, when several may run at once: one open run for each.
    subject: text().notNull().default(''),
    state: aiRunState().notNull().default('SENDING'),
    model: text().notNull(),
    // The provider's name for it, to collect the answer with.
    providerRef: text(),
    // FAQ: the help requests sent, in the order the model knows them by.
    ticketIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    results: integer().notNull().default(0),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    // Millionths of a dollar.
    costMicros: integer().notNull(),
    // A short reason for the log, never what was sent.
    error: text(),
    finishedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index('ai_usage_by_workspace').on(t.workspaceId, t.feature, t.createdAt.desc()),
    index('ai_usage_by_time').on(t.createdAt),
    uniqueIndex('ai_usage_one_open')
      .on(t.workspaceId, t.feature, t.subject)
      .where(sql`${t.state} in ('SENDING', 'SENT')`),
    check(
      'ai_usage_finished',
      sql`(${t.state} in ('DONE', 'FAILED')) = (${t.finishedAt} is not null)`,
    ),
  ],
);

export type AiFeature = (typeof aiFeature.enumValues)[number];
export type AiUsageRow = typeof aiUsage.$inferSelect;
