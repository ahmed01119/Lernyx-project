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
import { users } from '../../identity/infrastructure/identity.schema.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Content (section 8.2, M1, D77): course → unit → lesson. M1.1 holds the structure, M1.2 media,
// M1.3 publishing (when a course goes live, when each lesson shows, free previews).

export const courseKind = pgEnum('course_kind', ['REGULAR', 'REVISION']);
export const courseStatus = pgEnum('course_status', ['DRAFT', 'PUBLISHED', 'ARCHIVED']);
export const lessonVisibility = pgEnum('lesson_visibility', ['WITH_COURSE', 'SCHEDULED', 'HIDDEN']);
/** What an outline item is: a lesson to watch, or an exam (M3.1, its settings in `exams`). */
export const lessonKind = pgEnum('lesson_kind', ['LESSON', 'EXAM', 'ASSIGNMENT', 'LIVE']);

/** A course of one workspace. Removed courses are kept (`deleted_at`) for the audit trail. */
export const courses = pgTable(
  'courses',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: courseKind().notNull().default('REGULAR'),
    status: courseStatus().notNull().default('DRAFT'),
    // When it goes (or went) live. Set on publishing; a future time means "scheduled".
    publishAt: timestamptz(),
    title: text().notNull(),
    description: text(),
    // Lessons and exams open one after another for students (M3.4, D88).
    fixedOrder: boolean().notNull().default(false),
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
    check('courses_publish_at', sql`(${t.status} = 'DRAFT') = (${t.publishAt} is null)`),
  ],
);

/**
 * The teachers of a center's course (M5.2, R3). The course stays the center's; a teacher linked
 * here can edit it, and students see their names.
 */
export const courseTeachers = pgTable(
  'course_teachers',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    teacherUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.courseId, t.teacherUserId] }),
    index().on(t.workspaceId, t.teacherUserId),
    index().on(t.teacherUserId),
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

/**
 * An item inside a unit, in `position` order: a lesson, or an exam (M3.1), which shares the order,
 * the release rules and the free preview. `course_id` is kept for course-wide queries.
 */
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
    kind: lessonKind().notNull().default('LESSON'),
    title: text().notNull(),
    description: text(),
    position: integer().notNull(),
    // Shown with the course, from `release_at`, or not yet (M1.3).
    visibility: lessonVisibility().notNull().default('WITH_COURSE'),
    releaseAt: timestamptz(),
    // Anyone may watch it before buying.
    isFreePreview: boolean().notNull().default(false),
    // When students holding the course were told it is there (M4.2); null until it shows.
    announcedAt: timestamptz(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.unitId, t.position),
    index().on(t.courseId),
    // Items not announced yet, for the worker's release watch (M4.2).
    index('lessons_not_announced')
      .on(t.courseId)
      .where(sql`${t.announcedAt} is null`),
    index().on(t.workspaceId),
    check(
      'lessons_release_at',
      sql`(${t.visibility} = 'SCHEDULED') = (${t.releaseAt} is not null)`,
    ),
  ],
);

/**
 * What the student's assistant explains a lesson from (M10.4, D122), written or pasted by the
 * team. No row: the assistant is not offered on the lesson. Students never see it as it is.
 */
export const lessonTexts = pgTable(
  'lesson_texts',
  {
    lessonId: uuid()
      .primaryKey()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    body: text().notNull(),
    updatedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [index().on(t.workspaceId), index().on(t.updatedByUserId)],
);

export type CourseRow = typeof courses.$inferSelect;
export type UnitRow = typeof courseUnits.$inferSelect;
export type LessonRow = typeof lessons.$inferSelect;
export type LessonTextRow = typeof lessonTexts.$inferSelect;
