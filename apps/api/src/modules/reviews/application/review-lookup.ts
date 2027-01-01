import { Injectable } from '@nestjs/common';
import {
  type CourseRating,
  PUBLIC_REVIEWS_PAGE,
  type PublicReviewPage,
  RATING_MIN_SHOWN,
  type ReportBucket,
  reviewerName,
} from '@edu/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type ActivityPart, activityOf, type Period } from '../../../database/period.js';
import { ReviewRepository } from '../infrastructure/review.repository.js';

/**
 * What other modules may ask about ratings (section 7.1). Methods run in the caller's transaction,
 * scoped to the workspace.
 */
@Injectable()
export class ReviewLookup {
  constructor(private readonly repo: ReviewRepository) {}

  /** Reviews written, per day or month and in all (M4.5c-1, Super Admin scope). */
  platformWritten(tx: Tx, p: Period, bucket: ReportBucket): Promise<ActivityPart> {
    return activityOf(
      tx,
      sql`select workspace_id, student_user_id as student, created_at as at from course_reviews`,
      p,
      bucket,
      false,
    );
  }

  /** The stars a student gave, by course. */
  ownStars(tx: Tx, studentUserId: string, courseIds: string[]): Promise<Map<string, number>> {
    return this.repo.ownStars(tx, studentUserId, courseIds);
  }

  /** Ratings anyone may see: only courses with enough of them (D80). */
  async publicRatings(tx: Tx, workspaceId: string): Promise<Map<string, CourseRating>> {
    const all = await this.repo.ratings(tx, workspaceId);
    return new Map([...all].filter(([, r]) => r.count >= RATING_MIN_SHOWN));
  }

  /** The written ones of a course whose rating is shown. */
  async written(tx: Tx, courseId: string, cursor?: string): Promise<PublicReviewPage> {
    const rows = await this.repo.written(tx, courseId, cursor, PUBLIC_REVIEWS_PAGE + 1);
    const data = rows.slice(0, PUBLIC_REVIEWS_PAGE).map((r) => ({
      id: r.id,
      name: reviewerName(r.fullName),
      stars: r.stars,
      comment: r.comment!,
      createdAt: r.createdAt.toISOString(),
      reply: r.reply,
    }));
    return { data, nextCursor: rows.length > PUBLIC_REVIEWS_PAGE ? data.at(-1)!.id : null };
  }
}
