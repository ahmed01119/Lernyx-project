import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type BookBundleRow,
  bookBundles,
  bookCourses,
  type BookEditionRow,
  bookEditions,
  type BookRow,
  books,
  type ReadingProgressRow,
  readingProgress,
} from './book.schema.js';
import { courses } from './content.schema.js';

type NewBook = Pick<
  BookRow,
  'workspaceId' | 'title' | 'description' | 'gradeLevelId' | 'subjectId' | 'createdByUserId'
>;
export type BookChange = Partial<
  Pick<
    BookRow,
    | 'title'
    | 'description'
    | 'gradeLevelId'
    | 'subjectId'
    | 'status'
    | 'publishedAt'
    | 'coverRef'
    | 'fileAssetId'
    | 'sampleAssetId'
    | 'uploadAssetId'
    | 'pageCount'
    | 'samplePages'
    | 'alsoPrinted'
    | 'edition'
    | 'version'
    | 'deletedAt'
  >
>;

/** Books of the workspace in scope (row-level secured), without removed ones. */
@Injectable()
export class BookRepository {
  /** The newest books; for a center teacher (M5.3), only those going with their courses. */
  async list(tx: Tx, limit: number, teacherUserId: string | null = null): Promise<BookRow[]> {
    return tx
      .select()
      .from(books)
      .where(and(isNull(books.deletedAt), teacherUserId ? this.taughtBy(teacherUserId) : undefined))
      .orderBy(desc(books.id))
      .limit(limit);
  }

  async count(tx: Tx): Promise<number> {
    const [row] = await tx.select({ n: count() }).from(books).where(isNull(books.deletedAt));
    return row?.n ?? 0;
  }

  async find(
    tx: Tx,
    id: string,
    teacherUserId: string | null = null,
  ): Promise<BookRow | undefined> {
    const [row] = await tx
      .select()
      .from(books)
      .where(
        and(
          eq(books.id, id),
          isNull(books.deletedAt),
          teacherUserId ? this.taughtBy(teacherUserId) : undefined,
        ),
      );
    return row;
  }

  /** Books that go with a course the teacher is linked to (M5.3). */
  private taughtBy(teacherUserId: string) {
    return sql`exists (select 1 from book_courses bc
      join course_teachers ct on ct.course_id = bc.course_id
      where bc.book_id = ${books.id} and ct.teacher_user_id = ${teacherUserId})`;
  }

  /** The book, locked for a change. */
  async lock(tx: Tx, id: string): Promise<BookRow | undefined> {
    const [row] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, id), isNull(books.deletedAt)))
      .for('update');
    return row;
  }

  /** The book whose upload in progress is this file. */
  async byUpload(tx: Tx, mediaId: string): Promise<BookRow | undefined> {
    const [row] = await tx
      .select()
      .from(books)
      .where(and(eq(books.uploadAssetId, mediaId), isNull(books.deletedAt)))
      .for('update');
    return row;
  }

  async insert(tx: Tx, data: NewBook): Promise<BookRow> {
    const [row] = await tx.insert(books).values(data).returning();
    return row;
  }

  async update(tx: Tx, id: string, change: BookChange): Promise<BookRow> {
    const [row] = await tx.update(books).set(change).where(eq(books.id, id)).returning();
    return row;
  }

  /** Courses the book goes with, by title. Removed courses drop out. */
  async courses(tx: Tx, bookId: string): Promise<{ id: string; title: string }[]> {
    return tx
      .select({ id: courses.id, title: courses.title })
      .from(bookCourses)
      .innerJoin(courses, eq(courses.id, bookCourses.courseId))
      .where(and(eq(bookCourses.bookId, bookId), isNull(courses.deletedAt)))
      .orderBy(asc(courses.title));
  }

  /** How many of these ids are live courses of the workspace. */
  async liveCourseCount(tx: Tx, ids: string[]): Promise<number> {
    if (!ids.length) return 0;
    const [row] = await tx
      .select({ n: count() })
      .from(courses)
      .where(and(inArray(courses.id, ids), isNull(courses.deletedAt)));
    return row?.n ?? 0;
  }

  async setCourses(tx: Tx, workspaceId: string, bookId: string, courseIds: string[]) {
    await tx.delete(bookCourses).where(eq(bookCourses.bookId, bookId));
    if (courseIds.length) {
      await tx
        .insert(bookCourses)
        .values(courseIds.map((courseId) => ({ workspaceId, bookId, courseId })));
    }
  }

  // ---- Editions (M9.2) ----

  /** The editions of these books, newest first. */
  async editions(tx: Tx, bookIds: string[]): Promise<BookEditionRow[]> {
    if (!bookIds.length) return [];
    return tx
      .select()
      .from(bookEditions)
      .where(inArray(bookEditions.bookId, bookIds))
      .orderBy(desc(bookEditions.number));
  }

  async insertEdition(tx: Tx, data: typeof bookEditions.$inferInsert): Promise<void> {
    await tx.insert(bookEditions).values(data);
  }

  async updateEdition(
    tx: Tx,
    bookId: string,
    number: number,
    data: Partial<Pick<BookEditionRow, 'fileAssetId' | 'pageCount' | 'givenToHolders'>>,
  ): Promise<void> {
    await tx
      .update(bookEditions)
      .set(data)
      .where(and(eq(bookEditions.bookId, bookId), eq(bookEditions.number, number)));
  }

  /** Lets go of every older edition's file; returns their ids, to be released. */
  async dropEditionFiles(tx: Tx, bookId: string): Promise<string[]> {
    const kept = (await this.editions(tx, [bookId]))
      .map((e) => e.fileAssetId)
      .filter((id) => id !== null);
    await tx.update(bookEditions).set({ fileAssetId: null }).where(eq(bookEditions.bookId, bookId));
    return kept;
  }

  // ---- Reading (M2.4b) ----

  async bundle(tx: Tx, mediaAssetId: string): Promise<BookBundleRow | undefined> {
    const [row] = await tx
      .select()
      .from(bookBundles)
      .where(eq(bookBundles.mediaAssetId, mediaAssetId));
    return row;
  }

  /** Keeps a bundle; false when another one was made for the file at the same time. */
  async insertBundle(tx: Tx, row: Omit<BookBundleRow, 'createdAt'>): Promise<boolean> {
    const kept = await tx
      .insert(bookBundles)
      .values(row)
      .onConflictDoNothing()
      .returning({ ref: bookBundles.ref });
    return kept.length > 0;
  }

  /** Where a student stopped in these books. */
  async positions(tx: Tx, userId: string, bookIds: string[]): Promise<ReadingProgressRow[]> {
    if (!bookIds.length) return [];
    return tx
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, userId), inArray(readingProgress.bookId, bookIds)));
  }

  async savePosition(
    tx: Tx,
    row: Pick<ReadingProgressRow, 'userId' | 'bookId' | 'workspaceId' | 'page'>,
  ): Promise<void> {
    await tx
      .insert(readingProgress)
      .values(row)
      .onConflictDoUpdate({
        target: [readingProgress.userId, readingProgress.bookId],
        set: { page: row.page, updatedAt: sql`now()` },
      });
  }
}
