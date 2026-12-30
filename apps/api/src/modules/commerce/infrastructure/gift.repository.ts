import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import type { NewCode } from './code.repository.js';
import { type AccessCodeRow, accessCodes, bundles, paymentRequests } from './commerce.schema.js';

/** Codes made for gifts paid by transfer (M8.4), in a transaction scoped to the workspace. */
@Injectable()
export class GiftRepository {
  /** False when the code is already taken somewhere on the platform. */
  async insert(
    tx: Tx,
    workspaceId: string,
    giftPaymentId: string,
    code: NewCode,
  ): Promise<boolean> {
    const rows = await tx
      .insert(accessCodes)
      .values({ ...code, workspaceId, giftPaymentId })
      .onConflictDoNothing({ target: accessCodes.codeHash })
      .returning({ id: accessCodes.id });
    return rows.length > 0;
  }

  /** The codes of these payments. */
  async ofPayments(tx: Tx, paymentIds: string[]): Promise<AccessCodeRow[]> {
    if (!paymentIds.length) return [];
    return tx.select().from(accessCodes).where(inArray(accessCodes.giftPaymentId, paymentIds));
  }

  /** Newest first: those that can still be used, or the others; or one of them. */
  async list(
    tx: Tx,
    workspaceId: string,
    limit: number,
    which: { open: boolean } | { id: string },
  ) {
    const usable = and(
      eq(accessCodes.state, 'AVAILABLE'),
      sql`coalesce(${paymentRequests.accessUntil} >= (now() at time zone 'Africa/Cairo')::date, true)`,
    );
    return tx
      .select({
        code: accessCodes,
        payment: {
          buyerId: paymentRequests.studentUserId,
          kind: paymentRequests.kind,
          courseId: paymentRequests.courseId,
          bookId: paymentRequests.bookId,
          bundleId: paymentRequests.bundleId,
          pricePiasters: paymentRequests.pricePiasters,
          accessUntil: paymentRequests.accessUntil,
        },
        title: sql<string>`coalesce(${courses.title}, ${books.title}, ${bundles.title}, '')`,
      })
      .from(accessCodes)
      .innerJoin(paymentRequests, eq(paymentRequests.id, accessCodes.giftPaymentId))
      .leftJoin(courses, eq(courses.id, paymentRequests.courseId))
      .leftJoin(books, eq(books.id, paymentRequests.bookId))
      .leftJoin(bundles, eq(bundles.id, paymentRequests.bundleId))
      .where(
        and(
          eq(accessCodes.workspaceId, workspaceId),
          'id' in which
            ? eq(accessCodes.id, which.id)
            : which.open
              ? usable
              : or(notInArray(accessCodes.state, ['AVAILABLE']), sql`not (${usable})`),
        ),
      )
      .orderBy(desc(accessCodes.id))
      .limit(limit);
  }
}
