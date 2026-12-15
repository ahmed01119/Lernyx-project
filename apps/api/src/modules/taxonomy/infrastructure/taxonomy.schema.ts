import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz } from '../../../database/columns.js';

// Academic taxonomy (section 8.2, D11, R7): platform lookup data managed by the Super Admin.
// Not tenant data, so no row-level security; only admin endpoints write it. Items are
// deactivated rather than deleted, because courses and students will point at them.

const lookupColumns = {
  // Stable English key, e.g. GENERAL, SECONDARY, GRADE_3, PHYSICS.
  code: text().notNull(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  sortOrder: integer().notNull().default(0),
  isActive: boolean().notNull().default(true),
};

export const educationSystems = pgTable(
  'education_systems',
  { id: primaryId(), ...lookupColumns, ...timestamps },
  (t) => [uniqueIndex().on(t.code)],
);

export const educationStages = pgTable(
  'education_stages',
  {
    id: primaryId(),
    systemId: uuid()
      .notNull()
      .references(() => educationSystems.id, { onDelete: 'restrict' }),
    ...lookupColumns,
    ...timestamps,
  },
  (t) => [uniqueIndex().on(t.systemId, t.code)],
);

export const gradeLevels = pgTable(
  'grade_levels',
  {
    id: primaryId(),
    stageId: uuid()
      .notNull()
      .references(() => educationStages.id, { onDelete: 'restrict' }),
    ...lookupColumns,
    ...timestamps,
  },
  (t) => [uniqueIndex().on(t.stageId, t.code)],
);

export const subjects = pgTable(
  'subjects',
  { id: primaryId(), ...lookupColumns, ...timestamps },
  (t) => [uniqueIndex().on(t.code)],
);

/** Which subjects a grade studies (filled in by the Super Admin). */
export const gradeSubjects = pgTable(
  'grade_subjects',
  {
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'cascade' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gradeLevelId, t.subjectId] }), index().on(t.subjectId)],
);

export const academicYears = pgTable(
  'academic_years',
  {
    id: primaryId(),
    // e.g. 2026/2027
    label: text().notNull(),
    startsOn: date().notNull(),
    endsOn: date().notNull(),
    isCurrent: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex().on(t.label),
    uniqueIndex('academic_years_one_current')
      .on(t.isCurrent)
      .where(sql`${t.isCurrent}`),
  ],
);

export type SystemRow = typeof educationSystems.$inferSelect;
export type StageRow = typeof educationStages.$inferSelect;
export type GradeRow = typeof gradeLevels.$inferSelect;
export type SubjectRow = typeof subjects.$inferSelect;
export type AcademicYearRow = typeof academicYears.$inferSelect;
