import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  accessGrants,
  type CouponRow,
  coupons,
  referralCodes,
  type ReferralProgramRow,
  referralPrograms,
  type ReferralRow,
  referrals,
} from './commerce.schema.js';

type ProgramFields = Pick<
  ReferralProgramRow,
  'active' | 'kind' | 'percent' | 'amountPiasters' | 'couponDays' | 'maxRewards'
>;
export interface SettledReferral {
  referral: ReferralRow;
  coupon: CouponRow | null;
}

/** Referrals (M8.5), in a transaction scoped to the workspace; every query names it all the same. */
@Injectable()
export class ReferralRepository {
  async program(tx: Tx, workspaceId: string): Promise<ReferralProgramRow | undefined> {
    const [row] = await tx
      .select()
      .from(referralPrograms)
      .where(eq(referralPrograms.workspaceId, workspaceId));
    return row;
  }

  /** False when it changed since `version` (0: not set up yet). */
  async saveProgram(
    tx: Tx,
    workspaceId: string,
    fields: ProgramFields,
    version: number,
  ): Promise<boolean> {
    const rows = version
      ? await tx
          .update(referralPrograms)
          .set({ ...fields, version: version + 1 })
          .where(
            and(
              eq(referralPrograms.workspaceId, workspaceId),
              eq(referralPrograms.version, version),
            ),
          )
          .returning({ id: referralPrograms.id })
      : await tx
          .insert(referralPrograms)
          .values({ ...fields, workspaceId })
          .onConflictDoNothing({ target: referralPrograms.workspaceId })
          .returning({ id: referralPrograms.id });
    return rows.length > 0;
  }

  async codeOf(tx: Tx, workspaceId: string, studentUserId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ code: referralCodes.code })
      .from(referralCodes)
      .where(
        and(
          eq(referralCodes.workspaceId, workspaceId),
          eq(referralCodes.studentUserId, studentUserId),
        ),
      );
    return row?.code;
  }

  /** Does nothing when the student has one already, or the code is taken. */
  async addCode(tx: Tx, workspaceId: string, studentUserId: string, code: string): Promise<void> {
    await tx
      .insert(referralCodes)
      .values({ workspaceId, studentUserId, code })
      .onConflictDoNothing();
  }

  async inviter(tx: Tx, workspaceId: string, code: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: referralCodes.studentUserId })
      .from(referralCodes)
      .where(and(eq(referralCodes.workspaceId, workspaceId), eq(referralCodes.code, code)));
    return row?.id;
  }

  /** A friend belongs to the first invitation they came with. False when they have one. */
  async add(tx: Tx, values: typeof referrals.$inferInsert): Promise<boolean> {
    const rows = await tx
      .insert(referrals)
      .values(values)
      .onConflictDoNothing({ target: [referrals.workspaceId, referrals.friendUserId] })
      .returning({ id: referrals.id });
    return rows.length > 0;
  }

  /** The friend's invitation while nothing of theirs has been accepted, locked. */
  async waitingFor(
    tx: Tx,
    workspaceId: string,
    friendUserId: string,
  ): Promise<ReferralRow | undefined> {
    const [row] = await tx
      .select()
      .from(referrals)
      .where(
        and(
          eq(referrals.workspaceId, workspaceId),
          eq(referrals.friendUserId, friendUserId),
          isNull(referrals.paymentId),
        ),
      )
      .for('update');
    return row;
  }

  async settle(tx: Tx, id: string, paymentId: string, couponId: string | null): Promise<void> {
    await tx.update(referrals).set({ paymentId, couponId }).where(eq(referrals.id, id));
  }

  /** Coupons the student has earned with this teacher, whatever became of them. */
  async countRewards(tx: Tx, workspaceId: string, inviterUserId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(referrals)
      .where(
        and(
          eq(referrals.workspaceId, workspaceId),
          eq(referrals.inviterUserId, inviterUserId),
          isNotNull(referrals.couponId),
        ),
      );
    return row?.value ?? 0;
  }

  /** Undefined when the code is already a coupon's. */
  async addCoupon(tx: Tx, values: typeof coupons.$inferInsert): Promise<CouponRow | undefined> {
    const [row] = await tx
      .insert(coupons)
      .values(values)
      .onConflictDoNothing({ target: [coupons.workspaceId, coupons.code] })
      .returning();
    return row;
  }

  /** Newest first: the workspace's, one of them, or those of one inviter. */
  async list(
    tx: Tx,
    workspaceId: string,
    limit: number,
    which: { id?: string; inviterUserId?: string } = {},
  ): Promise<SettledReferral[]> {
    return tx
      .select({ referral: referrals, coupon: coupons })
      .from(referrals)
      .leftJoin(coupons, eq(coupons.id, referrals.couponId))
      .where(
        and(
          eq(referrals.workspaceId, workspaceId),
          which.id ? eq(referrals.id, which.id) : undefined,
          which.inviterUserId ? eq(referrals.inviterUserId, which.inviterUserId) : undefined,
        ),
      )
      .orderBy(desc(referrals.id))
      .limit(limit);
  }

  /** Teachers who ever gave the student access; needs the student's own scope. */
  async teachersOf(tx: Tx, studentUserId: string): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: accessGrants.workspaceId })
      .from(accessGrants)
      .where(eq(accessGrants.studentUserId, studentUserId));
    return rows.map((r) => r.id);
  }
}
