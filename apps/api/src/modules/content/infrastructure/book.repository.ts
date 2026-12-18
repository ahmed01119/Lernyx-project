import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bookCourses, type BookRow, books } from './book.schema.js';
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
    | 'version'
    | 'deletedAt'
  >
>;

/** Books of the workspace in scope (row-level secured), without removed ones. */
@Injectable()
export class BookRepository {
  async list(tx: Tx, limit: number): Promise<BookRow[]> {
    return tx
      .select()
      .from(books)
      .where(isNull(books.deletedAt))
      .orderBy(desc(books.id))
      .limit(limit);
  }

  async count(tx: Tx): Promise<number> {
    const [row] = await tx.select({ n: count() }).from(books).where(isNull(books.deletedAt));
    return row?.n ?? 0;
  }

  async find(tx: Tx, id: string): Promise<BookRow | undefined> {
    const [row] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, id), isNull(books.deletedAt)));
    return row;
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
}
