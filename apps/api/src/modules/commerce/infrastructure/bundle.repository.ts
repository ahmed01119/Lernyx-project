import { Injectable } from '@nestjs/common';
import { type AccessTarget, type BundleItem, courseState } from '@edu/shared';
import { and, asc, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import {
  bundleItems,
  type BundleRow,
  bundles,
  paymentRequestItems,
  paymentRequests,
  type ProductRow,
  products,
} from './commerce.schema.js';

export interface BundleContent extends BundleItem {
  /** Published now, and not removed. */
  live: boolean;
  /** Its own price while on sale. */
  pricePiasters: number | null;
}
export interface PaidItem extends BundleItem {
  rowId: string;
}

/** Bundles and what is in them (M8.2), in a transaction scoped to the workspace. */
@Injectable()
export class BundleRepository {
  /** Newest first, each with its price; or one of them. */
  async list(
    tx: Tx,
    workspaceId: string,
    limit: number,
    id?: string,
  ): Promise<{ bundle: BundleRow; product: ProductRow }[]> {
    return tx
      .select({ bundle: bundles, product: products })
      .from(bundles)
      .innerJoin(products, eq(products.bundleId, bundles.id))
      .where(and(eq(bundles.workspaceId, workspaceId), id ? eq(bundles.id, id) : undefined))
      .orderBy(desc(bundles.id))
      .limit(limit);
  }

  async countAll(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(bundles)
      .where(eq(bundles.workspaceId, workspaceId));
    return row?.value ?? 0;
  }

  async insert(tx: Tx, values: typeof bundles.$inferInsert): Promise<BundleRow> {
    const [row] = await tx.insert(bundles).values(values).returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    fields: Pick<BundleRow, 'title' | 'description' | 'version'>,
  ): Promise<void> {
    await tx.update(bundles).set(fields).where(eq(bundles.id, id));
  }

  async setItems(
    tx: Tx,
    workspaceId: string,
    bundleId: string,
    items: AccessTarget[],
  ): Promise<void> {
    await tx.delete(bundleItems).where(eq(bundleItems.bundleId, bundleId));
    await tx
      .insert(bundleItems)
      .values(items.map((item, position) => ({ workspaceId, bundleId, position, ...ids(item) })));
  }

  /** What is in each bundle, in order. */
  async contents(tx: Tx, bundleIds: string[]): Promise<(id: string) => BundleContent[]> {
    const found = new Map<string, BundleContent[]>(bundleIds.map((id) => [id, []]));
    if (!bundleIds.length) return () => [];
    const own = and(
      eq(products.onSale, true),
      // A bundle's items are courses and books; each has one price at most.
      eq(products.workspaceId, bundleItems.workspaceId),
    );
    const courseRows = await tx
      .select({
        bundleId: bundleItems.bundleId,
        position: bundleItems.position,
        id: courses.id,
        title: courses.title,
        status: courses.status,
        publishAt: courses.publishAt,
        deletedAt: courses.deletedAt,
        pricePiasters: products.pricePiasters,
      })
      .from(bundleItems)
      .innerJoin(courses, eq(courses.id, bundleItems.courseId))
      .leftJoin(products, and(eq(products.courseId, courses.id), own))
      .where(inArray(bundleItems.bundleId, bundleIds));
    const bookRows = await tx
      .select({
        bundleId: bundleItems.bundleId,
        position: bundleItems.position,
        id: books.id,
        title: books.title,
        status: books.status,
        deletedAt: books.deletedAt,
        pricePiasters: products.pricePiasters,
      })
      .from(bundleItems)
      .innerJoin(books, eq(books.id, bundleItems.bookId))
      .leftJoin(products, and(eq(products.bookId, books.id), own))
      .where(inArray(bundleItems.bundleId, bundleIds));
    const all = [
      ...courseRows.map((r) => ({
        ...r,
        kind: 'COURSE' as const,
        live: !r.deletedAt && courseState(r) === 'PUBLISHED',
      })),
      ...bookRows.map((r) => ({
        ...r,
        kind: 'BOOK' as const,
        live: !r.deletedAt && r.status === 'PUBLISHED',
      })),
    ].sort((a, b) => a.position - b.position);
    for (const { bundleId, kind, id, title, live, pricePiasters } of all) {
      found.get(bundleId)?.push({ kind, id, title, live, pricePiasters });
    }
    return (id) => found.get(id) ?? [];
  }

  /** Receipts accepted for each bundle. */
  async sold(tx: Tx, workspaceId: string): Promise<Map<string | null, number>> {
    const rows = await tx
      .select({ id: paymentRequests.bundleId, value: count() })
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.workspaceId, workspaceId),
          eq(paymentRequests.state, 'APPROVED'),
          eq(paymentRequests.kind, 'BUNDLE'),
          // Paid in parts (M8.3): one sale, counted with its first.
          or(isNull(paymentRequests.installmentNo), eq(paymentRequests.installmentNo, 1)),
        ),
      )
      .groupBy(paymentRequests.bundleId);
    return new Map(rows.map((r) => [r.id, r.value]));
  }

  // ---- What was paid for ----

  async addPaidItems(
    tx: Tx,
    workspaceId: string,
    paymentId: string,
    items: AccessTarget[],
  ): Promise<void> {
    await tx
      .insert(paymentRequestItems)
      .values(items.map((item) => ({ workspaceId, paymentId, ...ids(item) })));
  }

  /** What each of these payments was for, when it was for a bundle. */
  async paidItems(tx: Tx, paymentIds: string[]): Promise<(id: string) => PaidItem[]> {
    if (!paymentIds.length) return () => [];
    const rows = await tx
      .select({
        rowId: paymentRequestItems.id,
        paymentId: paymentRequestItems.paymentId,
        courseId: paymentRequestItems.courseId,
        bookId: paymentRequestItems.bookId,
        courseTitle: courses.title,
        bookTitle: books.title,
      })
      .from(paymentRequestItems)
      .leftJoin(courses, eq(courses.id, paymentRequestItems.courseId))
      .leftJoin(books, eq(books.id, paymentRequestItems.bookId))
      .where(inArray(paymentRequestItems.paymentId, paymentIds))
      .orderBy(asc(paymentRequestItems.id));
    const found = new Map<string, PaidItem[]>();
    for (const r of rows) {
      const item: PaidItem = {
        rowId: r.rowId,
        kind: r.courseId ? 'COURSE' : 'BOOK',
        id: (r.courseId ?? r.bookId)!,
        title: r.courseTitle ?? r.bookTitle ?? '',
      };
      found.set(r.paymentId, [...(found.get(r.paymentId) ?? []), item]);
    }
    return (id) => found.get(id) ?? [];
  }

  async setPaidGrant(tx: Tx, rowId: string, grantId: string): Promise<void> {
    await tx.update(paymentRequestItems).set({ grantId }).where(eq(paymentRequestItems.id, rowId));
  }
}

function ids({ kind, id }: AccessTarget) {
  return { courseId: kind === 'COURSE' ? id : null, bookId: kind === 'BOOK' ? id : null };
}

/** What the items cost one by one; null when one has no price of its own. */
export function separately(items: BundleContent[]): number | null {
  let sum = 0;
  for (const { pricePiasters } of items) {
    if (pricePiasters === null) return null;
    sum += pricePiasters;
  }
  return sum;
}
