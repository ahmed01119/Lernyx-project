import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';

/**
 * The one unused parent code of a student (M6.1, D107): a new code replaces it, using it deletes
 * it. Only an HMAC is kept. No row-level security, like `otp_codes`: the parent finds the row by
 * the code before anything ties them to the student.
 */
export const parentCodes = pgTable('parent_codes', {
  studentUserId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text().notNull().unique('parent_codes_code_hash_unique'),
  expiresAt: timestamptz().notNull(),
  ...timestamps,
});

/**
 * Who follows which student (M6.1). Ended, never deleted, so who could see a student's studying
 * and when stays known. Row-level security shows a row to its two people only.
 */
export const studentGuardians = pgTable(
  'student_guardians',
  {
    id: primaryId(),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    guardianUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    endedAt: timestamptz(),
    endedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('student_guardians_live')
      .on(t.studentUserId, t.guardianUserId)
      .where(sql`${t.endedAt} is null`),
    index().on(t.guardianUserId),
    index('student_guardians_ended_by')
      .on(t.endedByUserId)
      .where(sql`${t.endedByUserId} is not null`),
    check('student_guardians_two_people', sql`${t.studentUserId} <> ${t.guardianUserId}`),
    check('student_guardians_ended', sql`(${t.endedAt} is null) = (${t.endedByUserId} is null)`),
  ],
);

/**
 * A parent's leave for a student to use the assistant (M10.4a, D122): one live row for a student,
 * ended and never deleted, so who agreed, when and to which words stays known. Row-level security
 * shows it to its two people only.
 */
export const assistantConsents = pgTable(
  'assistant_consents',
  {
    id: primaryId(),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    guardianUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Which words they agreed to (`ASSISTANT_CONSENT_VERSION`). */
    wordsVersion: smallint().notNull(),
    endedAt: timestamptz(),
    endedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('assistant_consents_live')
      .on(t.studentUserId)
      .where(sql`${t.endedAt} is null`),
    index().on(t.studentUserId),
    index().on(t.guardianUserId),
    index('assistant_consents_ended_by')
      .on(t.endedByUserId)
      .where(sql`${t.endedByUserId} is not null`),
    check('assistant_consents_two_people', sql`${t.studentUserId} <> ${t.guardianUserId}`),
    check('assistant_consents_ended', sql`(${t.endedAt} is null) = (${t.endedByUserId} is null)`),
  ],
);

/**
 * Parents who asked for the weekly summary on WhatsApp (M6.3). A row is their agreement; turning
 * it off deletes the row, and the audit log keeps both. Seen by its owner only.
 */
export const weekMessageOptins = pgTable('week_message_optins', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  ...timestamps,
});

export const WEEK_MESSAGE_STATUSES = ['SENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;

/**
 * One WhatsApp summary per parent, child and week (M6.3), claimed before it is sent, so two
 * workers or a restart never send it twice. Only the worker sees these rows.
 */
export const weekMessages = pgTable(
  'week_messages',
  {
    guardianUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The week's Saturday. */
    week: date().notNull(),
    status: text({ enum: WEEK_MESSAGE_STATUSES }).notNull(),
    attempts: smallint().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.guardianUserId, t.studentUserId, t.week] }),
    index().on(t.studentUserId),
    check('week_messages_status', sql`${t.status} in ('SENDING', 'SENT', 'FAILED', 'SKIPPED')`),
  ],
);

export type AssistantConsentRow = typeof assistantConsents.$inferSelect;
export type StudentGuardianRow = typeof studentGuardians.$inferSelect;
