import { Injectable } from '@nestjs/common';
import type { AccessTarget } from '@edu/shared';
import { and, asc, count, desc, eq, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import {
  type AccessCodeBatchRow,
  type AccessCodeRow,
  accessCodeBatches,
  accessCodes,
  paymentRequestItems,
  paymentRequests,
} from './commerce.schema.js';

export type NewBatch = Omit<
  AccessCodeBatchRow,
  'id' | 'kind' | 'courseId' | 'bookId' | 'version' | 'createdAt' | 'updatedAt'
> & { target: AccessTarget };

export type NewCode = Pick<AccessCodeRow, 'codeHash' | 'codeSealed' | 'tail'>;

/** Count of a batch's codes in one state, as a number. */
const inState = (state: AccessCodeRow['state']) =>
  sql<number>`(select count(*)::int from ${accessCodes}
    where ${accessCodes.batchId} = ${accessCodeBatches.id} and ${accessCodes.state} = ${state})`;

/** Prepaid code batches and codes (M2.2). Every query runs scoped to the workspace (RLS). */
@Injectable()
export class CodeRepository {
  /** Batches newest first with their counts and the title of what they open; or one by id. */
  async listBatches(tx: Tx, limit: number, id?: string) {
    return tx
      .select({
        batch: accessCodeBatches,
        courseTitle: courses.title,
        bookTitle: books.title,
        redeemed: inState('REDEEMED'),
        disabled: inState('DISABLED'),
        available: inState('AVAILABLE'),
        expired: sql<boolean>`coalesce(${accessCodeBatches.redeemBy} < (now() at time zone 'Africa/Cairo')::date, false)`,
      })
      .from(accessCodeBatches)
      .leftJoin(courses, eq(courses.id, accessCodeBatches.courseId))
      .leftJoin(books, eq(books.id, accessCodeBatches.bookId))
      .where(id ? eq(accessCodeBatches.id, id) : undefined)
      .orderBy(desc(accessCodeBatches.id))
      .limit(limit);
  }

  async findBatch(tx: Tx, id: string, lock = false): Promise<AccessCodeBatchRow | undefined> {
    const query = tx.select().from(accessCodeBatches).where(eq(accessCodeBatches.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  async insertBatch(tx: Tx, values: NewBatch): Promise<AccessCodeBatchRow> {
    const { target, ...rest } = values;
    const [row] = await tx
      .insert(accessCodeBatches)
      .values({
        ...rest,
        kind: target.kind,
        courseId: target.kind === 'COURSE' ? target.id : null,
        bookId: target.kind === 'BOOK' ? target.id : null,
      })
      .returning();
    return row;
  }

  async updateBatch(tx: Tx, id: string, version: number): Promise<void> {
    await tx.update(accessCodeBatches).set({ version }).where(eq(accessCodeBatches.id, id));
  }

  /**
   * Adds codes to a batch; a code whose hash is already taken (anywhere on the platform) is
   * skipped. Returns how many went in, so the caller can make up the difference.
   */
  async insertCodes(
    tx: Tx,
    workspaceId: string,
    batchId: string,
    codes: NewCode[],
  ): Promise<number> {
    if (!codes.length) return 0;
    const rows = await tx
      .insert(accessCodes)
      .values(codes.map((c) => ({ ...c, workspaceId, batchId })))
      .onConflictDoNothing({ target: accessCodes.codeHash })
      .returning({ id: accessCodes.id });
    return rows.length;
  }

  /** A batch's codes in the order they were made, without the codes themselves. */
  async codes(tx: Tx, batchId: string) {
    return tx
      .select({
        id: accessCodes.id,
        tail: accessCodes.tail,
        state: accessCodes.state,
        redeemedByUserId: accessCodes.redeemedByUserId,
        redeemedAt: accessCodes.redeemedAt,
        version: accessCodes.version,
      })
      .from(accessCodes)
      .where(eq(accessCodes.batchId, batchId))
      .orderBy(asc(accessCodes.id));
  }

  /** A batch's codes, sealed, for printing again. */
  async sealedCodes(tx: Tx, batchId: string) {
    return tx
      .select({ codeSealed: accessCodes.codeSealed, state: accessCodes.state })
      .from(accessCodes)
      .where(eq(accessCodes.batchId, batchId))
      .orderBy(asc(accessCodes.id));
  }

  async findCode(tx: Tx, id: string, lock = false): Promise<AccessCodeRow | undefined> {
    const query = tx.select().from(accessCodes).where(eq(accessCodes.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /**
   * The code a student typed, whichever workspace it belongs to. Runs before any workspace is
   * known: row-level security shows only the row whose hash is in the transaction's scope.
   */
  async findByHash(tx: Tx, codeHash: string) {
    const [row] = await tx
      .select({ id: accessCodes.id, workspaceId: accessCodes.workspaceId })
      .from(accessCodes)
      .where(eq(accessCodes.codeHash, codeHash));
    return row;
  }

  async redeemCode(
    tx: Tx,
    code: AccessCodeRow,
    studentUserId: string,
    grantId: string | null,
  ): Promise<void> {
    await tx
      .update(accessCodes)
      .set({
        state: 'REDEEMED',
        redeemedAt: new Date(),
        redeemedByUserId: studentUserId,
        grantId,
        version: code.version + 1,
      })
      .where(eq(accessCodes.id, code.id));
  }

  async disableCode(tx: Tx, code: AccessCodeRow, byUserId: string): Promise<void> {
    await tx
      .update(accessCodes)
      .set({
        state: 'DISABLED',
        disabledAt: new Date(),
        disabledByUserId: byUserId,
        version: code.version + 1,
      })
      .where(eq(accessCodes.id, code.id));
  }

  /** Disables every code of the batch not used yet; returns how many. */
  async disableAvailable(tx: Tx, batchId: string, byUserId: string): Promise<number> {
    const rows = await tx
      .update(accessCodes)
      .set({
        state: 'DISABLED',
        disabledAt: new Date(),
        disabledByUserId: byUserId,
        version: sql`${accessCodes.version} + 1`,
      })
      .where(and(eq(accessCodes.batchId, batchId), eq(accessCodes.state, 'AVAILABLE')))
      .returning({ id: accessCodes.id });
    return rows.length;
  }

  /** Whether any code for the target can still be used: cards out there, or gifts (M8.4). */
  async hasOpenCodes(tx: Tx, target: AccessTarget): Promise<boolean> {
    const [batches, gifts, items] =
      target.kind === 'COURSE'
        ? [accessCodeBatches.courseId, paymentRequests.courseId, paymentRequestItems.courseId]
        : [accessCodeBatches.bookId, paymentRequests.bookId, paymentRequestItems.bookId];
    const today = sql`(now() at time zone 'Africa/Cairo')::date`;
    const [row] = await tx
      .select({ value: count() })
      .from(accessCodes)
      .leftJoin(accessCodeBatches, eq(accessCodeBatches.id, accessCodes.batchId))
      .leftJoin(paymentRequests, eq(paymentRequests.id, accessCodes.giftPaymentId))
      .where(
        and(
          eq(accessCodes.state, 'AVAILABLE'),
          or(
            eq(batches, target.id),
            eq(gifts, target.id),
            sql`exists (select 1 from ${paymentRequestItems}
              where ${paymentRequestItems.paymentId} = ${paymentRequests.id} and ${items} = ${target.id})`,
          ),
          sql`coalesce(${accessCodeBatches.redeemBy} >= ${today}, true)`,
          sql`coalesce(${paymentRequests.accessUntil} >= ${today}, true)`,
        ),
      );
    return (row?.value ?? 0) > 0;
  }
}
