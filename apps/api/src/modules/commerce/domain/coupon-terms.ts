import {
  type CouponDiscount,
  type CouponIssue,
  type CouponQuote,
  PRICE_MIN_PIASTERS,
} from '@edu/shared';

const POUND = 100;

/**
 * What is left to pay, in whole pounds (rounded down, for the student): a transfer of 127.5 is
 * easily sent wrong. Undefined when less than the lowest price would be left.
 */
export function discounted(
  pricePiasters: number,
  discount: CouponDiscount,
): Omit<CouponQuote, 'code'> | undefined {
  const off =
    discount.kind === 'PERCENT'
      ? (pricePiasters * discount.percent) / 100
      : discount.amountPiasters;
  const left = Math.floor((pricePiasters - off) / POUND) * POUND;
  if (left < PRICE_MIN_PIASTERS) return undefined;
  return { pricePiasters: left, discountPiasters: pricePiasters - left };
}

/** Why the coupon does not work today, if so. `mine`: its uses by the student asking. */
export function couponIssueNow(
  coupon: {
    active: boolean;
    expiresOn: string | null;
    maxUses: number | null;
    oncePerStudent: boolean;
  },
  uses: { all: number; mine: number },
  today: string,
): CouponIssue | null {
  if (!coupon.active) return 'CLOSED';
  if (coupon.expiresOn && coupon.expiresOn < today) return 'EXPIRED';
  if (coupon.oncePerStudent && uses.mine > 0) return 'ALREADY_USED';
  if (coupon.maxUses !== null && uses.all >= coupon.maxUses) return 'USED_UP';
  return null;
}
