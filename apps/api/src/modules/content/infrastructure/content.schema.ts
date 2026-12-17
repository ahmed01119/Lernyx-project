import { sql } from 'drizzle-orm';
import { index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Content (section 8.2, M1, D77): course → unit → lesson. Step M1.1 holds the structure; media,
// publishing and progress add their columns and tables in later steps.

export const courseKind = pgEnum('course_kind', ['REGULAR', 'REVISION']);
export const courseStatus = pgEnum('course_status', ['DRAFT', 'PUBLISHED', 'ARCHIVED']);

/** A course of one workspace. Removed courses are kept (`deleted_at`) for the audit trail. */
export const courses = pgTable(
  'courses',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: courseKind().notNull().default('REGULAR'),
    status: courseStatus().notNull().default('DRAFT'),
    title: text().notNull(),
    description: text(),
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'restrict' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    // Optimistic concurrency (section 9.5): bumped on every edit of the course's own fields.
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // The console list: newest first, without removed courses.
    index('courses_by_workspace')
      .on(t.workspaceId, t.id.desc())
      .where(sql`${t.deletedAt} is null`),
    index().on(t.gradeLevelId),
    index().on(t.subjectId),
    index().on(t.createdByUserId),
  ],
);

/** A course's sections, in `position` order. */
export const courseUnits = pgTable(
  'course_units',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    position: integer().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.courseId, t.position), index().on(t.workspaceId)],
);

/** A lesson inside a unit, in `position` order. `course_id` is kept for course-wide queries. */
export const lessons = pgTable(
  'lessons',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    unitId: uuid()
      .notNull()
      .references(() => courseUnits.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    description: text(),
    position: integer().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [index().on(t.unitId, t.position), index().on(t.courseId), index().on(t.workspaceId)],
);

export type CourseRow = typeof courses.$inferSelect;
export type UnitRow = typeof courseUnits.$inferSelect;
export type LessonRow = typeof lessons.$inferSelect;
