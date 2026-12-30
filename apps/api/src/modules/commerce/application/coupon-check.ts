import { HttpStatus, Injectable } from '@nestjs/common';
import {
  cairoToday,
  type CouponDiscount,
  type CouponIssue,
  type CouponQuote,
  type SaleTarget,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { couponIssueNow, discounted } from '../domain/coupon-terms.js';
import type { CouponRow } from '../infrastructure/commerce.schema.js';
import { CouponRepository, type CouponUses } from '../infrastructure/coupon.repository.js';
import { targetIds } from '../infrastructure/sale-target.js';

/** A coupon worked out on a price. `issue`: it does not work for this student now. */
export interface CheckedCoupon extends CouponQuote {
  id: string;
  issue: CouponIssue | null;
}

/**
 * A student's coupon against a course or book (M8.1). An unknown code, or one for something else,
 * is refused; what may change between trying a coupon and sending the receipt (`issue`) is told,
 * and the caller decides.
 */
@Injectable()
export class CouponCheck {
  constructor(private readonly coupons: CouponRepository) {}

  async check(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    code: string,
    target: SaleTarget,
    pricePiasters: number,
  ): Promise<CheckedCoupon> {
    const coupon = await this.coupons.byCode(tx, workspaceId, code);
    // One earned by somebody else (M8.5) is no coupon at all.
    if (!coupon || (coupon.ownerUserId && coupon.ownerUserId !== studentUserId))
      throw new AppError('COUPON_NOT_FOUND', HttpStatus.NOT_FOUND);
    const price = isFor(coupon, target) ? discounted(pricePiasters, discountOf(coupon)) : undefined;
    if (!price) throw new AppError('COUPON_NOT_FOR_THIS', HttpStatus.CONFLICT);
    const uses = await this.coupons.uses(tx, workspaceId, [coupon.id], studentUserId);
    return { id: coupon.id, code, ...price, issue: issueOf(coupon, uses(coupon.id)) };
  }

  /** Whether the student could use some coupon here now. */
  async anyFor(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    target: SaleTarget,
    pricePiasters: number,
  ): Promise<boolean> {
    const rows = await this.coupons.activeFor(tx, workspaceId, target, studentUserId);
    const uses = await this.coupons.uses(
      tx,
      workspaceId,
      rows.map((c) => c.id),
      studentUserId,
    );
    return rows.some((c) => !issueOf(c, uses(c.id)) && discounted(pricePiasters, discountOf(c)));
  }
}

export function discountOf(
  c: Pick<CouponRow, 'kind' | 'percent' | 'amountPiasters'>,
): CouponDiscount {
  return c.kind === 'PERCENT'
    ? { kind: 'PERCENT', percent: c.percent! }
    : { kind: 'AMOUNT', amountPiasters: c.amountPiasters! };
}

export function issueOf(c: CouponRow, uses: CouponUses): CouponIssue | null {
  return couponIssueNow(c, { all: uses.accepted + uses.waiting, mine: uses.mine }, cairoToday());
}

function isFor(c: CouponRow, target: SaleTarget): boolean {
  const own = c.courseId ?? c.bookId ?? c.bundleId;
  return (
    !own || targetIds(target)[c.courseId ? 'courseId' : c.bookId ? 'bookId' : 'bundleId'] === own
  );
}
