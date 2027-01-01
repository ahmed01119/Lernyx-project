import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * A student's rating of a course (D80): one each. The teacher may answer it and report it, never
 * remove it; only the Super Admin hides one, after a report.
 */
export const courseReviews = pgTable(
  'course_reviews',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    stars: integer().notNull(),
    comment: text(),
    reply: text(),
    repliedAt: timestamptz(),
    repliedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    reportState: text({ enum: ['OPEN', 'DISMISSED', 'UPHELD'] }),
    reportReason: text({ enum: ['ABUSE', 'PRIVATE_INFO', 'UNRELATED', 'OTHER'] }),
    reportNote: text(),
    reportedAt: timestamptz(),
    reportedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamptz(),
    decidedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    /** Set while the platform hides it; shown to the student and the teacher. */
    hiddenReason: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('course_reviews_one_each').on(t.courseId, t.studentUserId),
    index().on(t.workspaceId, t.id),
    index().on(t.studentUserId),
    index().on(t.repliedByUserId),
    index().on(t.reportedByUserId),
    index().on(t.decidedByUserId),
    index('course_reviews_reported')
      .on(t.reportState, t.id)
      .where(sql`${t.reportState} is not null`),
    check('course_reviews_stars', sql`${t.stars} between 1 and 5`),
    check('course_reviews_comment', sql`char_length(${t.comment}) between 1 and 500`),
    check('course_reviews_reply', sql`char_length(${t.reply}) between 1 and 500`),
    check(
      'course_reviews_report',
      sql`(${t.reportState} is null) = (${t.reportReason} is null) and (${t.reportState} is null) = (${t.reportedAt} is null)`,
    ),
    // Hidden exactly while a report is upheld.
    check(
      'course_reviews_hidden',
      sql`(${t.hiddenReason} is not null) = (coalesce(${t.reportState}, '') = 'UPHELD')`,
    ),
  ],
);

export type CourseReviewRow = typeof courseReviews.$inferSelect;
