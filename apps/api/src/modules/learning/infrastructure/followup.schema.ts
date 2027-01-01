import type { AlertDetails } from '@edu/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import type { SummaryWords } from '../domain/performance.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Student follow-up (section 8.2 `alert_rules` → `student_alerts` → `student_followups`, M4.4a,
// D91 decision 4). Courses and items are named by id without a foreign key, like help requests:
// what an alert found is kept in `details` as it was on its last morning.

export const alertRule = pgEnum('alert_rule', [
  'INACTIVE',
  'BEHIND',
  'MISSED_EXAM',
  'LOW_SCORE',
  'ACCESS_ENDING',
  'HELP_WAITING',
]);
export const alertStatus = pgEnum('alert_status', ['OPEN', 'RESOLVED', 'DISMISSED']);
export const contactMethod = pgEnum('contact_method', ['CALL', 'WHATSAPP', 'MESSAGE']);
export const contactOutcome = pgEnum('contact_outcome', ['REACHED', 'NO_ANSWER', 'PROMISED']);

/** A teacher's choice for one preset rule; a missing row means the rule's defaults. */
export const alertRules = pgTable(
  'alert_rules',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    rule: alertRule().notNull(),
    enabled: boolean().notNull(),
    value: integer(),
    updatedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.rule] }), index().on(t.updatedByUserId)],
);

/**
 * One reason to follow a student up. `key` names the case (rule, course, item): one open alert per
 * student and key. It closes by itself when the cause goes; closed by a member, it stays closed
 * while the cause lasts (`cause_gone` false), and a new one opens only if the cause comes back.
 */
export const studentAlerts = pgTable(
  'student_alerts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    rule: alertRule().notNull(),
    key: text().notNull(),
    courseId: uuid(),
    courseTitle: text(),
    targetId: uuid(),
    details: jsonb().$type<AlertDetails>().notNull(),
    status: alertStatus().notNull().default('OPEN'),
    openedAt: timestamptz().notNull().defaultNow(),
    // The last morning that found the cause.
    seenAt: timestamptz().notNull().defaultNow(),
    closedAt: timestamptz(),
    // Null when it closed by itself.
    closedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    reason: text(),
    causeGone: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('student_alerts_one_open')
      .on(t.workspaceId, t.studentUserId, t.key)
      .where(sql`${t.status} = 'OPEN'`),
    index('student_alerts_open')
      .on(t.workspaceId, t.studentUserId)
      .where(sql`${t.status} = 'OPEN'`),
    index('student_alerts_held_closed')
      .on(t.workspaceId, t.studentUserId, t.key)
      .where(sql`${t.status} <> 'OPEN' and not ${t.causeGone}`),
    index().on(t.studentUserId),
    index().on(t.closedByUserId),
    check('student_alerts_closed', sql`(${t.status} = 'OPEN') = (${t.closedAt} is null)`),
    check('student_alerts_reason', sql`char_length(coalesce(${t.reason}, '')) <= 300`),
    check('student_alerts_not_help', sql`${t.rule} <> 'HELP_WAITING'`),
  ],
);

/** Who follows a student up, and the next call they set (one row per student and teacher). */
export const studentFollowups = pgTable(
  'student_followups',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    holderUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    heldAt: timestamptz(),
    nextAt: timestamptz(),
    // Told when the next call is due: the member who set it.
    nextForUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    nextToldAt: timestamptz(),
    lastContactAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.studentUserId] }),
    index('student_followups_held')
      .on(t.workspaceId, t.holderUserId)
      .where(sql`${t.holderUserId} is not null`),
    index('student_followups_due')
      .on(t.nextAt)
      .where(sql`${t.nextAt} is not null and ${t.nextToldAt} is null`),
    index().on(t.studentUserId),
    index().on(t.holderUserId),
    index().on(t.nextForUserId),
  ],
);

/** One call, WhatsApp chat or message to a student, as the member wrote it. Never changed. */
export const followupContacts = pgTable(
  'followup_contacts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    byUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    method: contactMethod().notNull(),
    outcome: contactOutcome().notNull(),
    note: text(),
    nextAt: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.studentUserId, t.createdAt),
    index().on(t.studentUserId),
    index().on(t.byUserId),
    check('followup_contacts_note', sql`char_length(coalesce(${t.note}, '')) <= 1000`),
  ],
);

/**
 * The team's private notes about a student (M4.4b, D94): read by everyone with `students.view`,
 * written with `students.notes.manage`; never shown to the student.
 */
export const studentNotes = pgTable(
  'student_notes',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    authorUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    body: text().notNull(),
    pinned: boolean().notNull().default(false),
    editedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId, t.studentUserId, t.createdAt),
    index().on(t.studentUserId),
    index().on(t.authorUserId),
    check('student_notes_body', sql`char_length(${t.body}) between 1 and 2000`),
  ],
);

/**
 * The last summary AI wrote of a student in a course (M10.2, D120), for the team only: never shown
 * to the student. Deleted after 90 days.
 */
export const studentSummaries = pgTable(
  'student_summaries',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    words: jsonb().$type<SummaryWords>().notNull(),
    // What the facts were, to tell when something changed.
    factsKey: text().notNull(),
    byUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    writtenAt: timestamptz().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.studentUserId, t.courseId] }),
    index().on(t.workspaceId),
    index().on(t.courseId),
    index().on(t.byUserId),
    index().on(t.writtenAt),
  ],
);

export type StudentSummaryRow = typeof studentSummaries.$inferSelect;
export type AlertRuleRow = typeof alertRules.$inferSelect;
export type StudentAlertRow = typeof studentAlerts.$inferSelect;
export type StudentFollowupRow = typeof studentFollowups.$inferSelect;
export type FollowupContactRow = typeof followupContacts.$inferSelect;
export type StudentNoteRow = typeof studentNotes.$inferSelect;
