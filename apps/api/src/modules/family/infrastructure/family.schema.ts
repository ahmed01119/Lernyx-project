import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';

/**
 * The one unused parent code of a student (M6.1, D103): a new code replaces it, using it deletes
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

export type StudentGuardianRow = typeof studentGuardians.$inferSelect;
