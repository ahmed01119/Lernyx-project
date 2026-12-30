import { Injectable } from '@nestjs/common';
import { type AccessTarget, type AccessTerms, cairoToday as today } from '@edu/shared';
import { and, countDistinct, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bookEditions, books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { lastDayAfter } from '../domain/access-terms.js';
import { type AccessGrantRow, accessGrants } from './commerce.schema.js';

/** Today on Egypt's calendar, in SQL: access lasts through its last day there. */
const cairoToday = sql`(now() at time zone 'Africa/Cairo')::date`;
/** A grant that is not revoked and whose last day has not passed. */
const current = and(
  isNull(accessGrants.revokedAt),
  or(isNull(accessGrants.endsOn), gte(accessGrants.endsOn, cairoToday)),
);

export type NewGrant = Pick<
  AccessGrantRow,
  'workspaceId' | 'studentUserId' | 'endsOn' | 'source' | 'productId' | 'note' | 'grantedByUserId'
> & { target: AccessTarget };

/** Access grants (M2.1b). Every query runs in a transaction scoped to the workspace (RLS). */
@Injectable()
export class AccessRepository {
  /**
   * Grants not revoked, newest first, with the title of what they open; or one of them by id; or
   * those of one student (M4.4b).
   */
  async list(tx: Tx, limit: number, id?: string, studentUserId?: string) {
    return tx
      .select({
        grant: accessGrants,
        courseTitle: courses.title,
        bookTitle: books.title,
        current: sql<boolean>`${current!}`,
      })
      .from(accessGrants)
      .leftJoin(courses, eq(courses.id, accessGrants.courseId))
      .leftJoin(books, eq(books.id, accessGrants.bookId))
      .where(
        and(
          isNull(accessGrants.revokedAt),
          id ? eq(accessGrants.id, id) : undefined,
          studentUserId ? eq(accessGrants.studentUserId, studentUserId) : undefined,
        ),
      )
      .orderBy(desc(accessGrants.id))
      .limit(limit);
  }

  /** Students with live access to each of these courses (M4.2 release notices). */
  async courseHolders(tx: Tx, courseIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>(courseIds.map((id) => [id, []]));
    if (courseIds.length === 0) return result;
    const rows = await tx
      .selectDistinct({ courseId: accessGrants.courseId, userId: accessGrants.studentUserId })
      .from(accessGrants)
      .where(and(current, inArray(accessGrants.courseId, courseIds)));
    for (const r of rows) if (r.courseId) result.get(r.courseId)?.push(r.userId);
    return result;
  }

  /**
   * Live course grants of the scoped workspace, one row per student and course (M4.4a follow-up):
   * since when the student holds it, and its last day (null when one of them never ends). Only
   * published courses that are not removed.
   */
  async activeCourses(tx: Tx) {
    return tx
      .select({
        studentUserId: accessGrants.studentUserId,
        courseId: sql<string>`${accessGrants.courseId}`,
        courseTitle: courses.title,
        since: sql<Date>`min(${accessGrants.createdAt})`.mapWith(accessGrants.createdAt),
        endsOn: sql<
          string | null
        >`case when bool_or(${accessGrants.endsOn} is null) then null else max(${accessGrants.endsOn})::text end`,
      })
      .from(accessGrants)
      .innerJoin(courses, eq(courses.id, accessGrants.courseId))
      .where(and(current, eq(courses.status, 'PUBLISHED'), isNull(courses.deletedAt)))
      .groupBy(accessGrants.studentUserId, accessGrants.courseId, courses.title);
  }

  /** Workspaces with at least one live grant, across the platform (the worker's scope). */
  async workspacesWithStudents(tx: Tx): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: accessGrants.workspaceId })
      .from(accessGrants)
      .where(current);
    return rows.map((r) => r.id);
  }

  /**
   * Live grants whose last day is within `days` days from today in Cairo, with their titles. Ones
   * that only wait for the next part of a price (M8.3) are left out: `InstallmentWatch` tells those.
   */
  async endingWithin(tx: Tx, days: number) {
    return tx
      .select({
        grant: accessGrants,
        courseTitle: courses.title,
        bookTitle: books.title,
      })
      .from(accessGrants)
      .leftJoin(courses, eq(courses.id, accessGrants.courseId))
      .leftJoin(books, eq(books.id, accessGrants.bookId))
      .where(
        and(
          isNull(accessGrants.revokedAt),
          gte(accessGrants.endsOn, cairoToday),
          lte(accessGrants.endsOn, sql`${cairoToday} + ${days}::int`),
          sql`not exists (
            select 1 from installment_plan_items i
            join installment_plans p on p.id = i.plan_id
            where p.state = 'ACTIVE' and p.student_user_id = ${accessGrants.studentUserId}
              and (i.course_id = ${accessGrants.courseId} or i.book_id = ${accessGrants.bookId})
              and (i.ends_on is null or i.ends_on > ${accessGrants.endsOn}))`,
        ),
      );
  }

  async find(tx: Tx, id: string, lock = false): Promise<AccessGrantRow | undefined> {
    const query = tx.select().from(accessGrants).where(eq(accessGrants.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /** The student's live grant for a course or book, if any. */
  async currentFor(
    tx: Tx,
    studentUserId: string,
    target: AccessTarget,
  ): Promise<AccessGrantRow | undefined> {
    const [row] = await tx
      .select()
      .from(accessGrants)
      .where(and(eq(accessGrants.studentUserId, studentUserId), this.of(target), current))
      .orderBy(desc(accessGrants.id))
      .limit(1);
    return row;
  }

  /** Whether the student was ever given the course or book and it was not taken back. */
  async everHeld(tx: Tx, studentUserId: string, target: AccessTarget): Promise<boolean> {
    const [row] = await tx
      .select({ id: accessGrants.id })
      .from(accessGrants)
      .where(
        and(
          eq(accessGrants.studentUserId, studentUserId),
          this.of(target),
          isNull(accessGrants.revokedAt),
        ),
      )
      .limit(1);
    return !!row;
  }

  /**
   * What a student was given by every teacher and not taken back, newest first. Read in the
   * student's own scope, outside any workspace.
   */
  async ofStudent(tx: Tx, studentUserId: string, limit: number) {
    return tx
      .select({
        workspaceId: accessGrants.workspaceId,
        courseId: accessGrants.courseId,
        bookId: accessGrants.bookId,
        endsOn: accessGrants.endsOn,
        edition: accessGrants.edition,
        current: sql<boolean>`${current!}`,
      })
      .from(accessGrants)
      .where(and(eq(accessGrants.studentUserId, studentUserId), isNull(accessGrants.revokedAt)))
      .orderBy(desc(accessGrants.id))
      .limit(limit);
  }

  /** Whether the student holds any live grant in the workspace. */
  async isActiveStudent(tx: Tx, studentUserId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: accessGrants.id })
      .from(accessGrants)
      .where(and(eq(accessGrants.studentUserId, studentUserId), current))
      .limit(1);
    return !!row;
  }

  /** Students holding a live grant: the plan's "active students" (D25). */
  async countActiveStudents(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ value: countDistinct(accessGrants.studentUserId) })
      .from(accessGrants)
      .where(and(eq(accessGrants.workspaceId, workspaceId), current));
    return row?.value ?? 0;
  }

  /** Whether anyone was ever given the course or book and not revoked: its buyers keep it. */
  /** Students holding the target now, once each. */
  async currentHolders(tx: Tx, target: AccessTarget): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: accessGrants.studentUserId })
      .from(accessGrants)
      .where(and(this.of(target), current));
    return rows.map((r) => r.id);
  }

  /** Students holding a book now, given for an edition older than this one (M9.2). */
  async holdersBefore(tx: Tx, bookId: string, edition: number): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: accessGrants.studentUserId })
      .from(accessGrants)
      .where(and(eq(accessGrants.bookId, bookId), lt(accessGrants.edition, edition), current));
    return rows.map((r) => r.id);
  }

  async hasHolders(tx: Tx, target: AccessTarget): Promise<boolean> {
    const [row] = await tx
      .select({ id: accessGrants.id })
      .from(accessGrants)
      .where(and(this.of(target), isNull(accessGrants.revokedAt)))
      .limit(1);
    return !!row;
  }

  /**
   * Serialises grants in one workspace, so two at once cannot both take the plan's last student
   * place or give one student the same course twice. Released at the end of the transaction.
   */
  async lockWorkspace(tx: Tx, workspaceId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`grants:${workspaceId}`}, 0))`,
    );
  }

  /**
   * The last day the student has after getting these terms today, or undefined when they add
   * nothing. A newer edition of a book they hold adds something even when the last day stays
   * (M9.2): then it is the day they already have.
   */
  async after(
    tx: Tx,
    terms: AccessTerms,
    held: AccessGrantRow | undefined,
  ): Promise<{ endsOn: string | null; newEdition: boolean } | undefined> {
    const endsOn = lastDayAfter(terms, today(), held);
    if (endsOn !== undefined) return { endsOn, newEdition: false };
    if (!held || (terms.kind === 'UNTIL_DATE' && terms.until < today())) return undefined;
    return (await this.isBehind(tx, held)) ? { endsOn: held.endsOn, newEdition: true } : undefined;
  }

  /** Whether the grant is for an older edition of a book than the one on show (M9.2). */
  async isBehind(tx: Tx, held: AccessGrantRow): Promise<boolean> {
    if (!held.bookId || held.edition === null) return false;
    const [row] = await tx
      .select({
        behind: sql<boolean>`${books.edition} > greatest(${held.edition}::int, coalesce((
          select max(${bookEditions.number}) from ${bookEditions}
          where ${bookEditions.bookId} = ${held.bookId} and ${bookEditions.givenToHolders}), 1))`,
      })
      .from(books)
      .where(eq(books.id, held.bookId));
    return row?.behind ?? false;
  }

  /** Current holders of a book by the edition they were given (M9.2). */
  async readersByEdition(tx: Tx, bookId: string): Promise<{ edition: number; readers: number }[]> {
    const rows = await tx
      .select({ edition: accessGrants.edition, readers: countDistinct(accessGrants.studentUserId) })
      .from(accessGrants)
      .where(and(eq(accessGrants.bookId, bookId), current))
      .groupBy(accessGrants.edition);
    return rows.map((r) => ({ edition: r.edition ?? 1, readers: r.readers }));
  }

  /**
   * Gives the grant a new last day, or makes one when the student holds none. Paying brings the
   * edition of a book on show; with `keepEdition` (a later part of a price, M8.3) the student stays
   * on the one they started with.
   */
  async put(
    tx: Tx,
    held: AccessGrantRow | undefined,
    values: NewGrant,
    keepEdition = false,
  ): Promise<AccessGrantRow> {
    if (!held) return this.insert(tx, values, keepEdition);
    return this.update(tx, held.id, {
      endsOn: values.endsOn,
      version: held.version + 1,
      ...(!keepEdition && { edition: await this.editionOnShow(tx, values.target) }),
    });
  }

  /**
   * The book's edition now. Waits for one being released, which decides by the grants it sees
   * whether the older file is still needed.
   */
  private async editionOnShow(tx: Tx, target: AccessTarget): Promise<number | null> {
    if (target.kind !== 'BOOK') return null;
    const [row] = await tx
      .select({ edition: books.edition })
      .from(books)
      .where(eq(books.id, target.id))
      .for('share');
    return row?.edition ?? 1;
  }

  /** The edition of the student's last grant for the book, ended or not. */
  private async lastEdition(tx: Tx, studentUserId: string, target: AccessTarget) {
    const [row] = await tx
      .select({ edition: accessGrants.edition })
      .from(accessGrants)
      .where(
        and(
          eq(accessGrants.studentUserId, studentUserId),
          this.of(target),
          isNull(accessGrants.revokedAt),
        ),
      )
      .orderBy(desc(accessGrants.id))
      .limit(1);
    return row?.edition ?? null;
  }

  async insert(tx: Tx, values: NewGrant, keepEdition = false): Promise<AccessGrantRow> {
    const { target, ...fields } = values;
    const onShow = await this.editionOnShow(tx, target);
    const before = keepEdition ? await this.lastEdition(tx, values.studentUserId, target) : null;
    const [row] = await tx
      .insert(accessGrants)
      .values({
        ...fields,
        kind: target.kind,
        courseId: target.kind === 'COURSE' ? target.id : null,
        bookId: target.kind === 'BOOK' ? target.id : null,
        edition: before ?? onShow,
      })
      .returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    fields: Partial<
      Pick<AccessGrantRow, 'endsOn' | 'edition' | 'revokedAt' | 'revokedByUserId'>
    > & {
      version: number;
    },
  ): Promise<AccessGrantRow> {
    const [row] = await tx
      .update(accessGrants)
      .set(fields)
      .where(eq(accessGrants.id, id))
      .returning();
    return row;
  }

  /** Whether a grant is live now. */
  async isCurrent(tx: Tx, id: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: accessGrants.id })
      .from(accessGrants)
      .where(and(eq(accessGrants.id, id), current));
    return !!row;
  }

  private of(target: AccessTarget) {
    return target.kind === 'COURSE'
      ? eq(accessGrants.courseId, target.id)
      : eq(accessGrants.bookId, target.id);
  }
}
