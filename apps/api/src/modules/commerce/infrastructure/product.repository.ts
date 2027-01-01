import { Injectable } from '@nestjs/common';
import { courseState, type SaleTarget } from '@edu/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { BundleRepository } from './bundle.repository.js';
import { bundles, type ProductRow, products } from './commerce.schema.js';
import { targetIds } from './sale-target.js';

/** What a price belongs to. */
export type PriceTarget = SaleTarget;

export type ProductFields = Pick<
  ProductRow,
  | 'pricePiasters'
  | 'accessKind'
  | 'accessUntil'
  | 'accessDays'
  | 'installmentCount'
  | 'installmentDays'
  | 'giftable'
  | 'onSale'
>;

/** Products (M2.1). Every query runs in a transaction scoped to the workspace (RLS). */
@Injectable()
export class ProductRepository {
  constructor(private readonly bundles: BundleRepository) {}

  /** Whether the course, book or bundle exists in this workspace (removed ones do not). */
  async targetExists(tx: Tx, target: PriceTarget): Promise<boolean> {
    if (target.kind === 'BUNDLE') {
      const [bundle] = await tx
        .select({ id: bundles.id })
        .from(bundles)
        .where(eq(bundles.id, target.id));
      return !!bundle;
    }
    const table = target.kind === 'COURSE' ? courses : books;
    const [row] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, target.id), isNull(table.deletedAt)));
    return !!row;
  }

  /**
   * Title of a course or book, and whether students can see it now (published, its time come). A
   * bundle shows while everything in it does.
   */
  async shown(tx: Tx, target: PriceTarget): Promise<{ title: string; live: boolean } | undefined> {
    if (target.kind === 'COURSE') {
      const [course] = await tx
        .select({ title: courses.title, status: courses.status, publishAt: courses.publishAt })
        .from(courses)
        .where(and(eq(courses.id, target.id), isNull(courses.deletedAt)));
      return course && { title: course.title, live: courseState(course) === 'PUBLISHED' };
    }
    if (target.kind === 'BUNDLE') {
      const [bundle] = await tx
        .select({ title: bundles.title })
        .from(bundles)
        .where(eq(bundles.id, target.id));
      if (!bundle) return undefined;
      const items = (await this.bundles.contents(tx, [target.id]))(target.id);
      return { title: bundle.title, live: items.length > 0 && items.every((i) => i.live) };
    }
    const [book] = await tx
      .select({ title: books.title, status: books.status })
      .from(books)
      .where(and(eq(books.id, target.id), isNull(books.deletedAt)));
    return book && { title: book.title, live: book.status === 'PUBLISHED' };
  }

  /**
   * Courses and books that can be given (not removed), with their price's access terms when on
   * sale (M2.1b). Titles in alphabetical order, courses first.
   */
  async targets(tx: Tx) {
    const courseRows = await tx
      .select({ id: courses.id, title: courses.title, product: products })
      .from(courses)
      .leftJoin(products, and(eq(products.courseId, courses.id), eq(products.onSale, true)))
      .where(isNull(courses.deletedAt))
      .orderBy(asc(courses.title));
    const bookRows = await tx
      .select({ id: books.id, title: books.title, product: products })
      .from(books)
      .leftJoin(products, and(eq(products.bookId, books.id), eq(products.onSale, true)))
      .where(isNull(books.deletedAt))
      .orderBy(asc(books.title));
    return { courses: courseRows, books: bookRows };
  }

  async find(tx: Tx, target: PriceTarget, lock = false): Promise<ProductRow | undefined> {
    const query = tx.select().from(products).where(this.of(target));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  async insert(
    tx: Tx,
    values: ProductFields & {
      workspaceId: string;
      createdByUserId: string;
      target: PriceTarget;
    },
  ): Promise<ProductRow> {
    const { target, ...fields } = values;
    const [row] = await tx
      .insert(products)
      .values({
        ...fields,
        kind: target.kind,
        ...targetIds(target),
      })
      .returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    fields: ProductFields & { version: number },
  ): Promise<ProductRow> {
    const [row] = await tx.update(products).set(fields).where(eq(products.id, id)).returning();
    return row;
  }

  private of(target: PriceTarget) {
    if (target.kind === 'BUNDLE') return eq(products.bundleId, target.id);
    return target.kind === 'COURSE'
      ? eq(products.courseId, target.id)
      : eq(products.bookId, target.id);
  }
}
