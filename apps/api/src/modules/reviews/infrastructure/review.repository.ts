import { Injectable } from '@nestjs/common';
import type { CourseRating } from '@edu/shared';
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type CourseRow,
  courses,
  type LessonRow,
  lessons,
} from '../../content/infrastructure/content.schema.js';
import { lessonProgress } from '../../content/infrastructure/learning.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { type CourseReviewRow, courseReviews } from './review.schema.js';

export interface ReviewListed {
  review: CourseReviewRow;
  fullName: string;
  courseTitle: string;
  workspace: { id: string; name: string; slug: string };
}

/** Course ratings (M2.4c). Row-level secured by workspace; the Super Admin sees all. */
@Injectable()
export class ReviewRepository {
  async own(
    tx: Tx,
    courseId: string,
    studentUserId: string,
    lock = false,
  ): Promise<CourseReviewRow | undefined> {
    const query = tx
      .select()
      .from(courseReviews)
      .where(
        and(eq(courseReviews.courseId, courseId), eq(courseReviews.studentUserId, studentUserId)),
      );
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /** The stars a student gave, by course. */
  async ownStars(tx: Tx, studentUserId: string, courseIds: string[]): Promise<Map<string, number>> {
    if (!courseIds.length) return new Map();
    const rows = await tx
      .select({ courseId: courseReviews.courseId, stars: courseReviews.stars })
      .from(courseReviews)
      .where(
        and(
          eq(courseReviews.studentUserId, studentUserId),
          inArray(courseReviews.courseId, courseIds),
        ),
      );
    return new Map(rows.map((r) => [r.courseId, r.stars]));
  }

  /** A first rating, or the same student's new one: two sent at once end in one. */
  async save(
    tx: Tx,
    row: Pick<CourseReviewRow, 'workspaceId' | 'courseId' | 'studentUserId' | 'stars' | 'comment'>,
  ): Promise<void> {
    await tx
      .insert(courseReviews)
      .values(row)
      .onConflictDoUpdate({
        target: [courseReviews.courseId, courseReviews.studentUserId],
        set: { stars: row.stars, comment: row.comment, version: sql`${courseReviews.version} + 1` },
      });
  }

  async update(
    tx: Tx,
    id: string,
    fields: Partial<Omit<CourseReviewRow, 'id' | 'workspaceId' | 'version'>>,
  ): Promise<void> {
    await tx
      .update(courseReviews)
      .set({ ...fields, version: sql`${courseReviews.version} + 1` })
      .where(eq(courseReviews.id, id));
  }

  async remove(tx: Tx, id: string): Promise<void> {
    await tx.delete(courseReviews).where(eq(courseReviews.id, id));
  }

  async lock(tx: Tx, id: string): Promise<CourseReviewRow | undefined> {
    const [row] = await tx
      .select()
      .from(courseReviews)
      .where(eq(courseReviews.id, id))
      .for('update');
    return row;
  }

  /** With the names around it, newest first. */
  async list(
    tx: Tx,
    filter: {
      id?: string;
      workspaceId?: string;
      courseId?: string;
      stars?: number;
      report?: 'open' | 'answered';
      cursor?: string;
    },
    limit: number,
  ): Promise<ReviewListed[]> {
    return tx
      .select({
        review: courseReviews,
        fullName: users.fullName,
        courseTitle: courses.title,
        workspace: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
      })
      .from(courseReviews)
      .innerJoin(users, eq(users.id, courseReviews.studentUserId))
      .innerJoin(courses, eq(courses.id, courseReviews.courseId))
      .innerJoin(workspaces, eq(workspaces.id, courseReviews.workspaceId))
      .where(
        and(
          filter.id ? eq(courseReviews.id, filter.id) : undefined,
          filter.workspaceId ? eq(courseReviews.workspaceId, filter.workspaceId) : undefined,
          filter.courseId ? eq(courseReviews.courseId, filter.courseId) : undefined,
          filter.stars ? eq(courseReviews.stars, filter.stars) : undefined,
          filter.report === 'open' ? eq(courseReviews.reportState, 'OPEN') : undefined,
          filter.report === 'answered'
            ? inArray(courseReviews.reportState, ['DISMISSED', 'UPHELD'])
            : undefined,
          filter.cursor ? lt(courseReviews.id, filter.cursor) : undefined,
        ),
      )
      .orderBy(desc(courseReviews.id))
      .limit(limit);
  }

  /** Written ratings anyone may read, newest first. */
  async written(tx: Tx, courseId: string, cursor: string | undefined, limit: number) {
    return tx
      .select({
        id: courseReviews.id,
        fullName: users.fullName,
        stars: courseReviews.stars,
        comment: courseReviews.comment,
        reply: courseReviews.reply,
        createdAt: courseReviews.createdAt,
      })
      .from(courseReviews)
      .innerJoin(users, eq(users.id, courseReviews.studentUserId))
      .where(
        and(
          eq(courseReviews.courseId, courseId),
          isNotNull(courseReviews.comment),
          isNull(courseReviews.hiddenReason),
          cursor ? lt(courseReviews.id, cursor) : undefined,
        ),
      )
      .orderBy(desc(courseReviews.id))
      .limit(limit);
  }

  /** Average, count and spread per course; hidden ratings do not count. */
  async ratings(tx: Tx, workspaceId: string): Promise<Map<string, CourseRating>> {
    const rows = await tx
      .select({
        courseId: courseReviews.courseId,
        stars: courseReviews.stars,
        given: sql<number>`count(*)::int`,
      })
      .from(courseReviews)
      .where(and(eq(courseReviews.workspaceId, workspaceId), isNull(courseReviews.hiddenReason)))
      .groupBy(courseReviews.courseId, courseReviews.stars);
    const spread = new Map<string, CourseRating['stars']>();
    for (const r of rows) {
      const stars = spread.get(r.courseId) ?? [0, 0, 0, 0, 0];
      stars[r.stars - 1] = r.given;
      spread.set(r.courseId, stars);
    }
    return new Map([...spread].map(([id, stars]) => [id, ratingOf(stars)]));
  }

  async countOpenReports(tx: Tx): Promise<number> {
    return tx.$count(courseReviews, eq(courseReviews.reportState, 'OPEN'));
  }

  // ---- What rating depends on ----

  /** A course with its lessons, and how many the student finished. */
  async course(
    tx: Tx,
    courseId: string,
    studentUserId: string,
  ): Promise<{ course: CourseRow; lessons: LessonRow[]; done: number } | undefined> {
    const [course] = await tx
      .select()
      .from(courses)
      .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)));
    if (!course) return undefined;
    // Watched lessons count towards rating; exams do not.
    const all = await tx
      .select()
      .from(lessons)
      .where(and(eq(lessons.courseId, courseId), eq(lessons.kind, 'LESSON')));
    const done = await tx.$count(
      lessonProgress,
      and(
        eq(lessonProgress.courseId, courseId),
        eq(lessonProgress.userId, studentUserId),
        isNotNull(lessonProgress.completedAt),
      ),
    );
    return { course, lessons: all, done };
  }

  async courseTitles(tx: Tx, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await tx
      .select({ id: courses.id, title: courses.title })
      .from(courses)
      .where(inArray(courses.id, ids));
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  /** An active workspace by its address (that table has no row-level security). */
  async activeWorkspace(tx: Tx, slug: string): Promise<{ id: string } | undefined> {
    const [row] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(
        and(
          eq(workspaces.slug, slug.toLowerCase()),
          eq(workspaces.status, 'ACTIVE'),
          isNull(workspaces.deletedAt),
        ),
      );
    return row;
  }
}

/** The average (one decimal) and count of a spread of stars. */
export function ratingOf(stars: CourseRating['stars']): CourseRating {
  const count = stars.reduce((sum, n) => sum + n, 0);
  const total = stars.reduce((sum, n, i) => sum + n * (i + 1), 0);
  return { average: count ? Math.round((total / count) * 10) / 10 : 0, count, stars };
}
