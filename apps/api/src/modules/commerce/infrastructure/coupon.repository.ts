import { Injectable } from '@nestjs/common';
import type { SaleTarget } from '@edu/shared';
import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { bundles, type CouponRow, coupons, paymentRequests } from './commerce.schema.js';

export interface CouponUses {
  accepted: number;
  waiting: number;
  /** Of these, by the student asked about. */
  mine: number;
}
const NONE: CouponUses = { accepted: 0, waiting: 0, mine: 0 };

/** Coupons (M8.1), in a transaction scoped to the workspace; every query names it all the same. */
@Injectable()
export class CouponRepository {
  /**
   * The team's own, newest first, with the title of the one course, book or bundle a coupon is for.
   * Those students earned (M8.5) are not among them, here or in the count.
   */
  async list(tx: Tx, workspaceId: string, limit: number) {
    return tx
      .select({
        coupon: coupons,
        title: sql<string | null>`coalesce(${courses.title}, ${books.title}, ${bundles.title})`,
      })
      .from(coupons)
      .leftJoin(courses, eq(courses.id, coupons.courseId))
      .leftJoin(books, eq(books.id, coupons.bookId))
      .leftJoin(bundles, eq(bundles.id, coupons.bundleId))
      .where(and(eq(coupons.workspaceId, workspaceId), isNull(coupons.ownerUserId)))
      .orderBy(desc(coupons.id))
      .limit(limit);
  }

  async countAll(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(coupons)
      .where(and(eq(coupons.workspaceId, workspaceId), isNull(coupons.ownerUserId)));
    return row?.value ?? 0;
  }

  async lock(tx: Tx, workspaceId: string, id: string): Promise<CouponRow | undefined> {
    const [row] = await tx
      .select()
      .from(coupons)
      .where(and(eq(coupons.workspaceId, workspaceId), eq(coupons.id, id)))
      .for('update');
    return row;
  }

  async byCode(tx: Tx, workspaceId: string, code: string): Promise<CouponRow | undefined> {
    const [row] = await tx
      .select()
      .from(coupons)
      .where(and(eq(coupons.workspaceId, workspaceId), eq(coupons.code, code)));
    return row;
  }

  /** Coupons not closed this student could use for this course, book or bundle. */
  async activeFor(
    tx: Tx,
    workspaceId: string,
    target: SaleTarget,
    studentUserId: string,
  ): Promise<CouponRow[]> {
    const own = { COURSE: coupons.courseId, BOOK: coupons.bookId, BUNDLE: coupons.bundleId }[
      target.kind
    ];
    return tx
      .select()
      .from(coupons)
      .where(
        and(
          eq(coupons.workspaceId, workspaceId),
          eq(coupons.active, true),
          or(isNull(coupons.ownerUserId), eq(coupons.ownerUserId, studentUserId)),
          or(
            eq(own, target.id),
            and(isNull(coupons.courseId), isNull(coupons.bookId), isNull(coupons.bundleId)),
          ),
        ),
      );
  }

  async insert(tx: Tx, values: typeof coupons.$inferInsert): Promise<CouponRow> {
    const [row] = await tx.insert(coupons).values(values).returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    fields: Pick<CouponRow, 'maxUses' | 'expiresOn' | 'active' | 'version'>,
  ): Promise<void> {
    await tx.update(coupons).set(fields).where(eq(coupons.id, id));
  }

  /** Payments accepted or waiting with each coupon; refused and withdrawn ones are not uses. */
  async uses(
    tx: Tx,
    workspaceId: string,
    ids: string[],
    studentUserId?: string,
  ): Promise<(id: string) => CouponUses> {
    if (!ids.length) return () => NONE;
    const p = paymentRequests;
    const rows = await tx
      .select({
        id: p.couponId,
        accepted: sql<number>`(count(*) filter (where ${p.state} = 'APPROVED'))::int`,
        waiting: sql<number>`(count(*) filter (where ${p.state} = 'PENDING'))::int`,
        mine: studentUserId
          ? sql<number>`(count(*) filter (where ${p.studentUserId} = ${studentUserId}))::int`
          : sql<number>`0`,
      })
      .from(p)
      .where(
        and(
          eq(p.workspaceId, workspaceId),
          inArray(p.couponId, ids),
          inArray(p.state, ['PENDING', 'APPROVED']),
        ),
      )
      .groupBy(p.couponId);
    const found = new Map(rows.map(({ id, ...uses }) => [id, uses]));
    return (id) => found.get(id) ?? NONE;
  }
}
