import { Injectable } from '@nestjs/common';
import type { AccessTarget, PaymentInstallment, SaleTarget } from '@edu/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { MIN_MARKS, NEAR_COPY } from '../domain/receipt-image.js';
import {
  bundles,
  paymentRequestItems,
  type PaymentRequestRow,
  paymentRequests,
  type TransferAccountRow,
  transferAccounts,
} from './commerce.schema.js';
import { targetIds, targetOf } from './sale-target.js';

/** Receipts a new picture is compared with: the workspace's latest. */
const COMPARED = 2000;
/** Look-alikes shown to the reviewer. */
const MATCHES = 5;

type Payment = typeof paymentRequests;
/** The fingerprint is long and only compared inside the database, so it is never read. */
type Fingerprint = 'imageMarks' | 'imageFaint';
const columns = (() => {
  const all: Partial<ReturnType<typeof getTableColumns<Payment>>> =
    getTableColumns(paymentRequests);
  const rest = { ...all };
  delete rest.imageMarks;
  delete rest.imageFaint;
  return rest as Omit<ReturnType<typeof getTableColumns<Payment>>, Fingerprint>;
})();

export type PaymentRow = Omit<PaymentRequestRow, Fingerprint>;
export type NewPayment = Omit<
  Payment['$inferInsert'],
  | 'id'
  | 'kind'
  | 'courseId'
  | 'bookId'
  | 'bundleId'
  | 'state'
  | 'createdAt'
  | 'updatedAt'
  | 'version'
> & { target: SaleTarget };

/**
 * Transfer accounts and payments by transfer (M2.3), in a transaction scoped to the workspace. A
 * student's own payments show across workspaces (row-level security), so every query about a
 * workspace names it.
 */
@Injectable()
export class PaymentRepository {
  // ---- Transfer accounts ----

  /** Open ones first, then in the order they were added. */
  async accounts(tx: Tx, workspaceId: string, openOnly = false): Promise<TransferAccountRow[]> {
    return tx
      .select()
      .from(transferAccounts)
      .where(
        and(
          eq(transferAccounts.workspaceId, workspaceId),
          openOnly ? eq(transferAccounts.active, true) : undefined,
        ),
      )
      .orderBy(desc(transferAccounts.active), asc(transferAccounts.id));
  }

  async account(tx: Tx, id: string, lock = false): Promise<TransferAccountRow | undefined> {
    const query = tx.select().from(transferAccounts).where(eq(transferAccounts.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  async insertAccount(
    tx: Tx,
    values: typeof transferAccounts.$inferInsert,
  ): Promise<TransferAccountRow> {
    const [row] = await tx.insert(transferAccounts).values(values).returning();
    return row;
  }

  async updateAccount(
    tx: Tx,
    id: string,
    fields: Pick<TransferAccountRow, 'method' | 'account' | 'holderName' | 'active' | 'version'>,
  ): Promise<TransferAccountRow> {
    const [row] = await tx
      .update(transferAccounts)
      .set(fields)
      .where(eq(transferAccounts.id, id))
      .returning();
    return row;
  }

  // ---- Payments ----

  async insert(tx: Tx, values: NewPayment): Promise<PaymentRow> {
    const { target, ...fields } = values;
    const [row] = await tx
      .insert(paymentRequests)
      .values({
        ...fields,
        kind: target.kind,
        ...targetIds(target),
      })
      .returning(columns);
    return row;
  }

  async find(
    tx: Tx,
    workspaceId: string,
    id: string,
    lock = false,
  ): Promise<PaymentRow | undefined> {
    const query = tx
      .select(columns)
      .from(paymentRequests)
      .where(and(eq(paymentRequests.workspaceId, workspaceId), eq(paymentRequests.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /** One of the student's own payments, whichever teacher it is with. */
  async findOwn(tx: Tx, studentUserId: string, id: string): Promise<PaymentRow | undefined> {
    const [row] = await tx
      .select(columns)
      .from(paymentRequests)
      .where(and(eq(paymentRequests.studentUserId, studentUserId), eq(paymentRequests.id, id)));
    return row;
  }

  async answer(
    tx: Tx,
    payment: Pick<PaymentRow, 'id' | 'version'>,
    fields: Partial<
      Pick<
        PaymentRow,
        | 'state'
        | 'rejectReason'
        | 'reviewNote'
        | 'reviewedByUserId'
        | 'reviewedAt'
        | 'grantId'
        | 'installmentPlanId'
      >
    >,
  ): Promise<void> {
    await tx
      .update(paymentRequests)
      .set({ ...fields, version: payment.version + 1 })
      .where(eq(paymentRequests.id, payment.id));
  }

  /** The student's last payment for a course or book, for themselves or as a gift. */
  async latest(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    target: SaleTarget,
    gift: boolean,
  ): Promise<PaymentRow | undefined> {
    const [row] = await tx
      .select(columns)
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.workspaceId, workspaceId),
          eq(paymentRequests.studentUserId, studentUserId),
          of(target),
          eq(paymentRequests.gift, gift),
        ),
      )
      .orderBy(desc(paymentRequests.id))
      .limit(1);
    return row;
  }

  /** A student's payments with every teacher, newest first (read by their own scope). */
  async ofStudent(tx: Tx, studentUserId: string, limit: number): Promise<PaymentRow[]> {
    return tx
      .select(columns)
      .from(paymentRequests)
      .where(eq(paymentRequests.studentUserId, studentUserId))
      .orderBy(desc(paymentRequests.id))
      .limit(limit);
  }

  /** Waiting ones oldest first, answered ones by when they were answered. */
  async list(tx: Tx, workspaceId: string, waiting: boolean, limit: number) {
    return tx
      .select({ payment: columns, title: this.title() })
      .from(paymentRequests)
      .leftJoin(courses, eq(courses.id, paymentRequests.courseId))
      .leftJoin(books, eq(books.id, paymentRequests.bookId))
      .leftJoin(bundles, eq(bundles.id, paymentRequests.bundleId))
      .where(
        and(
          eq(paymentRequests.workspaceId, workspaceId),
          waiting
            ? eq(paymentRequests.state, 'PENDING')
            : inArray(paymentRequests.state, ['APPROVED', 'REJECTED']),
        ),
      )
      .orderBy(waiting ? asc(paymentRequests.id) : desc(paymentRequests.reviewedAt))
      .limit(limit);
  }

  async titles(tx: Tx, rows: Pick<PaymentRow, 'courseId' | 'bookId' | 'bundleId'>[]) {
    const ids = (key: 'courseId' | 'bookId' | 'bundleId') => [
      ...new Set(rows.map((r) => r[key]).filter((id): id is string => !!id)),
    ];
    const found = new Map<string, string>();
    const courseIds = ids('courseId');
    const bookIds = ids('bookId');
    const bundleIds = ids('bundleId');
    const named = [
      ...(courseIds.length
        ? await tx
            .select({ id: courses.id, title: courses.title })
            .from(courses)
            .where(inArray(courses.id, courseIds))
        : []),
      ...(bookIds.length
        ? await tx
            .select({ id: books.id, title: books.title })
            .from(books)
            .where(inArray(books.id, bookIds))
        : []),
      ...(bundleIds.length
        ? await tx
            .select({ id: bundles.id, title: bundles.title })
            .from(bundles)
            .where(inArray(bundles.id, bundleIds))
        : []),
    ];
    for (const { id, title } of named) found.set(id, title);
    return found;
  }

  async countPending(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(paymentRequests)
      .where(
        and(eq(paymentRequests.workspaceId, workspaceId), eq(paymentRequests.state, 'PENDING')),
      );
    return row?.value ?? 0;
  }

  /** Whether a receipt for the course or book, or a bundle with it, still waits for an answer. */
  async hasPending(tx: Tx, target: AccessTarget): Promise<boolean> {
    const [row] = await tx
      .select({ id: paymentRequests.id })
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.state, 'PENDING'),
          or(
            of(target),
            inArray(
              paymentRequests.id,
              tx
                .select({ id: paymentRequestItems.paymentId })
                .from(paymentRequestItems)
                .where(
                  eq(
                    target.kind === 'COURSE'
                      ? paymentRequestItems.courseId
                      : paymentRequestItems.bookId,
                    target.id,
                  ),
                ),
            ),
          ),
        ),
      )
      .limit(1);
    return !!row;
  }

  /** Whether the teacher already accepted a payment with this operation number. */
  async referenceUsed(tx: Tx, workspaceId: string, reference: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: paymentRequests.id })
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.workspaceId, workspaceId),
          eq(paymentRequests.reference, reference),
          eq(paymentRequests.state, 'APPROVED'),
        ),
      )
      .limit(1);
    return !!row;
  }

  /**
   * Other receipts with the same operation number or almost the same picture. The student's own
   * refused or withdrawn tries for the same course or book are left out: sending those again is
   * what they were asked to do.
   */
  async matches(tx: Tx, payment: PaymentRow) {
    const p = paymentRequests;
    const recent = tx
      .select({ id: p.id })
      .from(p)
      .where(eq(p.workspaceId, payment.workspaceId))
      .orderBy(desc(p.id))
      .limit(COMPARED);
    const sameReference = sql<boolean>`${p.reference} = ${payment.reference}`;
    // See `domain/receipt-image.ts`: clear marks of either picture missing from the other.
    const near = tx.execute<{ id: string }>(sql`
      select other.id
      from ${p} other, ${p} mine,
        greatest(bit_count(other.image_marks), bit_count(mine.image_marks)) as marks
      where mine.id = ${payment.id}
        and other.id in (${recent})
        and marks >= ${MIN_MARKS}
        and bit_count(other.image_marks & ~mine.image_faint)
          + bit_count(mine.image_marks & ~other.image_faint) < marks * ${NEAR_COPY}::float8`);
    const nearIds = (await near).rows.map((r) => r.id);
    const target = targetOf(payment);
    return tx
      .select({ payment: columns, sameReference })
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.workspaceId, payment.workspaceId),
          ne(paymentRequests.id, payment.id),
          or(sameReference, nearIds.length ? inArray(p.id, nearIds) : undefined),
          or(
            ne(paymentRequests.studentUserId, payment.studentUserId),
            sql`(${of(target)}) is not true`,
            notInArray(paymentRequests.state, ['REJECTED', 'CANCELLED']),
          ),
        ),
      )
      .orderBy(desc(sameReference), desc(paymentRequests.id))
      .limit(MATCHES);
  }

  private title() {
    return sql<string>`coalesce(${courses.title}, ${books.title}, ${bundles.title}, '')`;
  }
}

/** Which part of a price the payment is (M8.3); null when it is all of it. */
export function installmentOf(row: PaymentRow): PaymentInstallment | null {
  return row.installmentNo && row.installmentCount
    ? { no: row.installmentNo, count: row.installmentCount }
    : null;
}

function of(target: SaleTarget) {
  if (target.kind === 'BUNDLE') return eq(paymentRequests.bundleId, target.id);
  return target.kind === 'COURSE'
    ? eq(paymentRequests.courseId, target.id)
    : eq(paymentRequests.bookId, target.id);
}
