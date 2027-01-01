import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, min, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { products } from '../../commerce/infrastructure/commerce.schema.js';
import { bookCourses, bookEditions, books } from '../../content/infrastructure/book.schema.js';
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
  ): Promise<{ id: string; name: string; slug: string; type: 'TEACHER' | 'CENTER' } | undefined> {
    const [row] = await tx
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        type: workspaces.type,
      })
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
        pricePiasters: products.pricePiasters,
        accessKind: products.accessKind,
        accessUntil: products.accessUntil,
        accessDays: products.accessDays,
        installmentCount: products.installmentCount,
        installmentDays: products.installmentDays,
        giftable: products.giftable,
      })
      .from(courses)
      .innerJoin(gradeLevels, eq(gradeLevels.id, courses.gradeLevelId))
      .innerJoin(subjects, eq(subjects.id, courses.subjectId))
      .leftJoin(products, and(eq(products.courseId, courses.id), eq(products.onSale, true)))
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

  /** Lessons and exams of these courses, in order (exams are listed since M3.2). */
  async lessons(tx: Tx, courseIds: string[]) {
    if (!courseIds.length) return [];
    return tx
      .select({
        id: lessons.id,
        courseId: lessons.courseId,
        unitId: lessons.unitId,
        kind: lessons.kind,
        title: lessons.title,
        visibility: lessons.visibility,
        releaseAt: lessons.releaseAt,
        isFreePreview: lessons.isFreePreview,
      })
      .from(lessons)
      .where(inArray(lessons.courseId, courseIds))
      .orderBy(asc(lessons.position));
  }

  /**
   * Published books, newest first, with their grade and subject names (M1.6b). With `courseId`,
   * only the books linked to that course; with `bookId`, that book only.
   */
  async liveBooks(tx: Tx, filter: { bookId?: string; courseId?: string } = {}) {
    return tx
      .select({
        id: books.id,
        title: books.title,
        description: books.description,
        coverRef: books.coverRef,
        pageCount: books.pageCount,
        samplePages: books.samplePages,
        sampleAssetId: books.sampleAssetId,
        alsoPrinted: books.alsoPrinted,
        publishedAt: books.publishedAt,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
        pricePiasters: products.pricePiasters,
        accessKind: products.accessKind,
        accessUntil: products.accessUntil,
        accessDays: products.accessDays,
        installmentCount: products.installmentCount,
        installmentDays: products.installmentDays,
        giftable: products.giftable,
      })
      .from(books)
      .innerJoin(gradeLevels, eq(gradeLevels.id, books.gradeLevelId))
      .innerJoin(subjects, eq(subjects.id, books.subjectId))
      .leftJoin(products, and(eq(products.bookId, books.id), eq(products.onSale, true)))
      .where(
        and(
          eq(books.status, 'PUBLISHED'),
          isNull(books.deletedAt),
          filter.bookId ? eq(books.id, filter.bookId) : undefined,
          filter.courseId
            ? inArray(
                books.id,
                tx
                  .select({ id: bookCourses.bookId })
                  .from(bookCourses)
                  .where(eq(bookCourses.courseId, filter.courseId)),
              )
            : undefined,
        ),
      )
      .orderBy(sql`${books.publishedAt} desc`, sql`${books.id} desc`);
  }

  /** The edition of a book on show, once it had more than one (M9.2). */
  async edition(tx: Tx, bookId: string) {
    const [row] = await tx
      .select({
        number: bookEditions.number,
        label: bookEditions.label,
        changes: bookEditions.changes,
      })
      .from(bookEditions)
      .where(eq(bookEditions.bookId, bookId))
      .orderBy(sql`${bookEditions.number} desc`)
      .limit(1);
    return row ?? null;
  }

  /** The courses a book is linked to, by id (the caller keeps the live ones). */
  async bookCourseIds(tx: Tx, bookId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: bookCourses.courseId })
      .from(bookCourses)
      .where(eq(bookCourses.bookId, bookId));
    return rows.map((r) => r.id);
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
