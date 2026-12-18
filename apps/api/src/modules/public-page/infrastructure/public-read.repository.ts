import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, min, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { courses, courseUnits, lessons } from '../../content/infrastructure/content.schema.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * What the public pages read (M1.4b). The workspace is found by its address first (that table has
 * no row-level security); everything else runs in a transaction scoped to that workspace.
 */
@Injectable()
export class PublicReadRepository {
  /** An active workspace by its address. */
  async activeWorkspace(
    tx: Tx,
    slug: string,
  ): Promise<{ id: string; name: string; slug: string } | undefined> {
    const [row] = await tx
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(
        and(
          eq(workspaces.slug, slug),
          eq(workspaces.status, 'ACTIVE'),
          isNull(workspaces.deletedAt),
        ),
      );
    return row;
  }

  /** Courses that are live now, newest first, with their grade and subject names. */
  async liveCourses(tx: Tx, now: Date, courseId?: string) {
    return tx
      .select({
        id: courses.id,
        title: courses.title,
        kind: courses.kind,
        description: courses.description,
        status: courses.status,
        publishAt: courses.publishAt,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
      })
      .from(courses)
      .innerJoin(gradeLevels, eq(gradeLevels.id, courses.gradeLevelId))
      .innerJoin(subjects, eq(subjects.id, courses.subjectId))
      .where(
        and(
          eq(courses.status, 'PUBLISHED'),
          lte(courses.publishAt, now),
          isNull(courses.deletedAt),
          courseId ? eq(courses.id, courseId) : undefined,
        ),
      )
      .orderBy(sql`${courses.publishAt} desc`, sql`${courses.id} desc`);
  }

  async units(tx: Tx, courseIds: string[]) {
    if (!courseIds.length) return [];
    return tx
      .select({ id: courseUnits.id, courseId: courseUnits.courseId, title: courseUnits.title })
      .from(courseUnits)
      .where(inArray(courseUnits.courseId, courseIds))
      .orderBy(asc(courseUnits.position));
  }

  async lessons(tx: Tx, courseIds: string[]) {
    if (!courseIds.length) return [];
    return tx
      .select({
        id: lessons.id,
        courseId: lessons.courseId,
        unitId: lessons.unitId,
        title: lessons.title,
        visibility: lessons.visibility,
        releaseAt: lessons.releaseAt,
        isFreePreview: lessons.isFreePreview,
      })
      .from(lessons)
      .where(inArray(lessons.courseId, courseIds))
      .orderBy(asc(lessons.position));
  }

  /** The next time something on the page appears by itself: a scheduled course or lesson. */
  async nextChange(tx: Tx, now: Date): Promise<Date | null> {
    const [course] = await tx
      .select({ at: min(courses.publishAt) })
      .from(courses)
      .where(
        and(eq(courses.status, 'PUBLISHED'), gt(courses.publishAt, now), isNull(courses.deletedAt)),
      );
    const [lesson] = await tx
      .select({ at: min(lessons.releaseAt) })
      .from(lessons)
      .innerJoin(courses, eq(courses.id, lessons.courseId))
      .where(
        and(
          eq(lessons.visibility, 'SCHEDULED'),
          gt(lessons.releaseAt, now),
          eq(courses.status, 'PUBLISHED'),
          isNull(courses.deletedAt),
        ),
      );
    const times = [course?.at, lesson?.at].filter((t): t is Date => !!t);
    return times.length ? new Date(Math.min(...times.map((t) => t.getTime()))) : null;
  }
}
