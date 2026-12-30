import { z } from 'zod';
import type { AssignmentOutlineInfo } from '../assessment/assignment.schemas.js';
import type { ExamOutlineInfo } from '../assessment/exam.schemas.js';
import type { LiveOutlineInfo } from '../live/live.schemas.js';
import type { MediaSummary } from './media.schemas.js';

// Content contracts (M1): courses, units and lessons (D77). M1.1 structure, M1.2 media,
// M1.3 publishing; watching adds its fields in M1.5.

export const COURSE_KINDS = ['REGULAR', 'REVISION'] as const;
export type CourseKind = (typeof COURSE_KINDS)[number];

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

/** What the console shows: a published course whose time has not come is "scheduled". */
export type CourseState = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';

export const LESSON_VISIBILITIES = ['WITH_COURSE', 'SCHEDULED', 'HIDDEN'] as const;
export type LessonVisibility = (typeof LESSON_VISIBILITIES)[number];

/** An outline item: a lesson, an exam (M3.1), an assignment (M3.5) or a live class (M7.1). */
export const LESSON_KINDS = ['LESSON', 'EXAM', 'ASSIGNMENT', 'LIVE'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

/** How far ahead a course or lesson may be scheduled. */
export const MAX_SCHEDULE_DAYS = 365;

/** Upper bounds that keep one course's outline small enough to load and reorder in one go. */
export const COURSE_LIMITS = {
  units: 100,
  /** Lessons and exams together. */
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
  /** Each lesson or exam opens only after the one before it is finished (M3.4, D88). */
  fixedOrder: z.boolean().optional(),
});

export const courseListQuerySchema = z.object({
  status: z.enum(COURSE_STATUSES, 'INVALID').optional(),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const unitSchema = z.object({ title });

const when = z.iso.datetime({ offset: true, error: 'INVALID' });

/**
 * Publish now (no `publishAt`, or a time already past) or at a set time (M1.3). Also re-schedules
 * a course that is not live yet, and brings an archived course back.
 */
export const publishCourseSchema = z.object({
  version: z.number().int().min(1),
  publishAt: when.optional(),
});

/** Back to draft, or archived (closed to new buyers). */
export const courseVersionSchema = z.object({ version: z.number().int().min(1) });

/** When a lesson shows to students, and whether anyone may watch it before buying. */
export const lessonReleaseSchema = z
  .object({
    version: z.number().int().min(1),
    visibility: z.enum(LESSON_VISIBILITIES, 'INVALID'),
    releaseAt: when.optional(),
    isFreePreview: z.boolean(),
  })
  .refine((v) => (v.visibility === 'SCHEDULED') === (v.releaseAt !== undefined), {
    path: ['releaseAt'],
    message: 'REQUIRED',
  });

export const createLessonSchema = z.object({
  unitId: id,
  title,
  kind: z.enum(LESSON_KINDS, 'INVALID').default('LESSON'),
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
  /** When it goes (or went) live; null for a draft. */
  publishAt: string | null;
  gradeLevelId: string;
  subjectId: string;
  unitCount: number;
  lessonCount: number;
  examCount: number;
  assignmentCount: number;
  liveCount: number;
  /** Lessons and exams open one after another (M3.4, D88). */
  fixedOrder: boolean;
  /** A center's course (M5.2, R3): the center's teachers linked to it; empty elsewhere. */
  teachers: { userId: string; fullName: string }[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LessonOutline {
  id: string;
  unitId: string;
  kind: LessonKind;
  title: string;
  description: string | null;
  visibility: LessonVisibility;
  /** Set when `visibility` is SCHEDULED. */
  releaseAt: string | null;
  isFreePreview: boolean;
  version: number;
  /** Videos and files, in order (M1.2). Always empty for an exam. */
  media: MediaSummary[];
  /** Set for an exam (M3.1). */
  exam: ExamOutlineInfo | null;
  /** Set for an assignment (M3.5). */
  assignment: AssignmentOutlineInfo | null;
  /** Set for a live class (M7.1). */
  live: LiveOutlineInfo | null;
}

export interface UnitOutline {
  id: string;
  title: string;
  lessons: LessonOutline[];
}

export interface CourseDetail extends CourseSummary {
  description: string | null;
  /** The platform's meeting room is set up, so live classes may be added (M7.1). */
  liveReady: boolean;
  units: UnitOutline[];
}

export interface CourseList {
  items: CourseSummary[];
  nextCursor: string | null;
}

// ---- Publishing rules (M1.3), shared by the API and the apps ----

export function courseState(
  course: { status: CourseStatus; publishAt: string | Date | null },
  now: Date = new Date(),
): CourseState {
  if (course.status !== 'PUBLISHED') return course.status;
  return course.publishAt && new Date(course.publishAt) > now ? 'SCHEDULED' : 'PUBLISHED';
}

/**
 * Whether students see a lesson: its course is live (published and its time has come; archived
 * courses stay open to those who bought them) and the lesson itself is not hidden or still waiting.
 * Staff of the workspace see every lesson.
 */
export function isLessonReleased(
  course: { status: CourseStatus; publishAt: string | Date | null },
  lesson: { visibility: LessonVisibility; releaseAt: string | Date | null },
  now: Date = new Date(),
): boolean {
  const state = courseState(course, now);
  if (state !== 'PUBLISHED' && state !== 'ARCHIVED') return false;
  if (lesson.visibility === 'HIDDEN') return false;
  if (lesson.visibility === 'SCHEDULED') {
    return !!lesson.releaseAt && new Date(lesson.releaseAt) <= now;
  }
  return true;
}
