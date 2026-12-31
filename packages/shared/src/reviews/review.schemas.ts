import { z } from 'zod';
import { ERASED_NAME } from '../auth/closure.js';

// Course ratings (D80, M2.4c): 1 to 5 stars and an optional comment, by students who hold the
// course and really watched part of it.

/** Lessons to finish before rating; all of them in a shorter course. */
export const RATE_AFTER_LESSONS = 3;
/** Ratings a course needs before anyone but its team sees them. */
export const RATING_MIN_SHOWN = 5;
export const REVIEW_COMMENT_MAX = 500;
export const REVIEW_REPLY_MAX = 500;
export const REVIEW_REPORT_NOTE_MAX = 300;
export const REVIEW_HIDE_REASON_MAX = 300;
/** Comments on the course page before "show more", and each page after it. */
export const PUBLIC_REVIEWS_PAGE = 6;

/** Lessons of a course to finish before rating it. */
export const lessonsToRate = (total: number): number => Math.min(RATE_AFTER_LESSONS, total);

export const mayRate = (done: number, total: number): boolean =>
  total > 0 && done >= lessonsToRate(total);

/** First names written as two words, kept together. */
const TWO_WORD_NAMES = /^(عبد|أبو|ابو|abd|abdel|abdul|abo|abu)$/i;

/** How a reviewer is shown: the first name and the next name's first letter (many are minors). */
export function reviewerName(fullName: string): string {
  if (fullName === ERASED_NAME) return fullName;
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const own = words.length > 1 && TWO_WORD_NAMES.test(words[0] ?? '') ? 2 : 1;
  const first = words.slice(0, own).join(' ');
  const next = words[own];
  return next ? `${first} ${[...next][0]}.` : first;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'TOO_LONG')
    .nullish()
    .transform((v) => v || null);

export const saveReviewSchema = z.object({
  stars: z.number('REQUIRED').int('INVALID').min(1, 'INVALID').max(5, 'INVALID'),
  comment: optionalText(REVIEW_COMMENT_MAX),
});
export type SaveReview = z.input<typeof saveReviewSchema>;

/** An empty reply takes the reply away. The version keeps a reply off a comment that changed. */
export const replyReviewSchema = z.object({
  version: z.number().int().min(1),
  reply: optionalText(REVIEW_REPLY_MAX),
});

export const REVIEW_REPORT_REASONS = ['ABUSE', 'PRIVATE_INFO', 'UNRELATED', 'OTHER'] as const;
export type ReviewReportReason = (typeof REVIEW_REPORT_REASONS)[number];

export const reportReviewSchema = z
  .object({
    version: z.number().int().min(1),
    reason: z.enum(REVIEW_REPORT_REASONS, 'INVALID'),
    note: optionalText(REVIEW_REPORT_NOTE_MAX),
  })
  .refine((r) => r.reason !== 'OTHER' || r.note, { path: ['note'], message: 'REQUIRED' });

/** `reason` is shown to the student and the teacher when a review is hidden. */
export const decideReviewSchema = z
  .object({
    version: z.number().int().min(1),
    hide: z.boolean(),
    reason: optionalText(REVIEW_HIDE_REASON_MAX),
  })
  .refine((d) => !d.hide || d.reason, { path: ['reason'], message: 'REQUIRED' });

export const REVIEW_REPORT_STATES = ['OPEN', 'DISMISSED', 'UPHELD'] as const;
/** `OPEN`: waits for the Super Admin; `DISMISSED`: the review stays; `UPHELD`: it was hidden. */
export type ReviewReportState = (typeof REVIEW_REPORT_STATES)[number];

export const teamReviewsQuerySchema = z.object({
  courseId: z.uuid('INVALID').optional(),
  stars: z.coerce.number().int().min(1).max(5).optional(),
  cursor: z.uuid('INVALID').optional(),
});
export const adminReviewsQuerySchema = z.object({
  state: z.enum(['open', 'answered']).default('open'),
  cursor: z.uuid('INVALID').optional(),
});

// ---- Answers ----

/** The student's own rating. */
export interface OwnReview {
  stars: number;
  comment: string | null;
  updatedAt: string;
  reply: string | null;
  /** Hidden by the platform: why. Such a rating can no longer be changed or deleted. */
  hiddenReason: string | null;
}

/** Where the signed-in student stands with rating a course. */
export interface MyRating {
  /** Holds the course, or held it until it ended. */
  held: boolean;
  /** Lessons finished, and how many are needed first. */
  done: number;
  needed: number;
  review: OwnReview | null;
}

export interface CourseRating {
  /** One decimal. */
  average: number;
  count: number;
  /** How many gave 1, 2, 3, 4 and 5 stars. */
  stars: [number, number, number, number, number];
}

export interface PublicReview {
  id: string;
  /** `reviewerName`, never the full name. */
  name: string;
  stars: number;
  comment: string;
  createdAt: string;
  reply: string | null;
}

export interface PublicReviewPage {
  data: PublicReview[];
  nextCursor: string | null;
}

/** A rating as the teacher's team sees it. */
export interface TeamReview {
  id: string;
  version: number;
  course: { id: string; title: string };
  name: string;
  stars: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  reply: string | null;
  repliedAt: string | null;
  report: { state: ReviewReportState; reason: ReviewReportReason; note: string | null } | null;
  hiddenReason: string | null;
}

export interface TeamReviewSummary {
  /** Over all courses, hidden ones left out; null with no ratings. */
  rating: CourseRating | null;
  courses: { id: string; title: string; average: number; count: number }[];
}

/** A reported rating for the Super Admin, with the student's full name. */
export interface AdminReview extends TeamReview {
  fullName: string;
  workspace: { id: string; name: string; slug: string };
  reportedAt: string;
}
