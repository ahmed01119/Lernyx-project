import { z } from 'zod';
import type { MediaSummary } from './media.schemas.js';

// Content contracts (M1): courses, units and lessons (D77). Step M1.1 covers the structure only;
// media, publishing and watching add their fields in later steps.

export const COURSE_KINDS = ['REGULAR', 'REVISION'] as const;
export type CourseKind = (typeof COURSE_KINDS)[number];

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

/** Upper bounds that keep one course's outline small enough to load and reorder in one go. */
export const COURSE_LIMITS = {
  units: 100,
  lessons: 500,
} as const;

const title = z.string().trim().min(2, 'TOO_SHORT').max(120, 'TOO_LONG');
const description = z.string().trim().max(2000, 'TOO_LONG');
const id = z.uuid('INVALID');

export const createCourseSchema = z.object({
  title,
  kind: z.enum(COURSE_KINDS, 'INVALID').default('REGULAR'),
  gradeLevelId: id,
  subjectId: id,
  description: description.optional(),
});

/** Every field is optional; `version` is the one the client last read (section 9.5). */
export const updateCourseSchema = z.object({
  version: z.number().int().min(1),
  title: title.optional(),
  kind: z.enum(COURSE_KINDS, 'INVALID').optional(),
  gradeLevelId: id.optional(),
  subjectId: id.optional(),
  description: description.optional(),
});

export const courseListQuerySchema = z.object({
  status: z.enum(COURSE_STATUSES, 'INVALID').optional(),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const unitSchema = z.object({ title });

export const createLessonSchema = z.object({
  unitId: id,
  title,
});

export const updateLessonSchema = z.object({
  version: z.number().int().min(1),
  title: title.optional(),
  description: description.optional(),
});

/**
 * The whole order of a course at once: units in order, each with its lessons in order. A lesson
 * may move to another unit. It must list exactly the course's current units and lessons.
 */
export const outlineOrderSchema = z.object({
  units: z
    .array(
      z.object({
        id,
        lessonIds: z.array(id).max(COURSE_LIMITS.lessons),
      }),
    )
    .max(COURSE_LIMITS.units),
});

// ---- Responses ----

export interface CourseSummary {
  id: string;
  title: string;
  kind: CourseKind;
  status: CourseStatus;
  gradeLevelId: string;
  subjectId: string;
  unitCount: number;
  lessonCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LessonOutline {
  id: string;
  unitId: string;
  title: string;
  description: string | null;
  version: number;
  /** Videos and files, in order (M1.2). */
  media: MediaSummary[];
}

export interface UnitOutline {
  id: string;
  title: string;
  lessons: LessonOutline[];
}

export interface CourseDetail extends CourseSummary {
  description: string | null;
  units: UnitOutline[];
}

export interface CourseList {
  items: CourseSummary[];
  nextCursor: string | null;
}
