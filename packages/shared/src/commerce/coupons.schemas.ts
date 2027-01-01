import { z } from 'zod';
import { toAsciiDigits } from '../auth/identifier.js';
import { type SaleTarget, saleTargetSchema } from './access.schemas.js';
import { PRICE_MAX_PIASTERS, PRICE_MIN_PIASTERS } from './pricing.schemas.js';

// Discount coupons (M8.1, D111). One code many students may type while paying, unlike a prepaid
// code (M2.2), which opens a course by itself and works once. What the student saves comes out of
// the teacher's own price (D4).

export const COUPON_KINDS = ['PERCENT', 'AMOUNT'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];

export const COUPON_CODE_MIN = 3;
export const COUPON_CODE_MAX = 20;
/** A coupon never makes anything free: access given for nothing is given by hand (M2.1b). */
export const COUPON_PERCENT_MAX = 99;
export const COUPON_USES_MAX = 100_000;
/** Coupons one workspace keeps, closed ones included; all are listed at once. */
export const COUPONS_MAX = 300;

/** A coupon as typed, without spaces or dashes and in capitals; null when it cannot be one. */
export function normalizeCoupon(input: string): string | null {
  const plain = toAsciiDigits(input).replace(/[\s-]/g, '').toUpperCase();
  const fits = plain.length >= COUPON_CODE_MIN && plain.length <= COUPON_CODE_MAX;
  return fits && /^[A-Z0-9]+$/.test(plain) ? plain : null;
}

export const couponCodeSchema = z
  .string()
  .max(64, 'INVALID_COUPON')
  .transform((value, ctx) => {
    const plain = normalizeCoupon(value);
    if (plain) return plain;
    ctx.addIssue({ code: 'custom', message: value.trim() ? 'INVALID_COUPON' : 'REQUIRED' });
    return z.NEVER;
  });

export const couponDiscountSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({
      kind: z.literal('PERCENT'),
      percent: z
        .number('INVALID')
        .int('INVALID')
        .min(1, 'TOO_LOW')
        .max(COUPON_PERCENT_MAX, 'TOO_HIGH'),
    }),
    z.object({
      kind: z.literal('AMOUNT'),
      amountPiasters: z
        .number('INVALID')
        .int('INVALID')
        .min(PRICE_MIN_PIASTERS, 'TOO_LOW')
        .max(PRICE_MAX_PIASTERS, 'TOO_HIGH'),
    }),
  ],
  'INVALID',
);
export type CouponDiscount = z.infer<typeof couponDiscountSchema>;

const limits = {
  /** Students' payments it may lower in all; null: no limit. */
  maxUses: z
    .number('INVALID')
    .int('INVALID')
    .min(1, 'TOO_LOW')
    .max(COUPON_USES_MAX, 'TOO_HIGH')
    .nullable(),
  /** Its last day on Egypt's calendar; null: none. */
  expiresOn: z.iso.date('INVALID').nullable(),
};

export const createCouponSchema = z.object({
  code: couponCodeSchema,
  discount: couponDiscountSchema,
  /** Null: everything the teacher sells, later things too. */
  target: saleTargetSchema.nullable(),
  oncePerStudent: z.boolean(),
  ...limits,
});

/** The code, discount and target stay as made: students may already have been told them. */
export const updateCouponSchema = z.object({
  ...limits,
  active: z.boolean(),
  version: z.number().int().min(1),
});

/** Why a coupon does not work now. `ALREADY_USED`: by this student, when once each. */
export const COUPON_ISSUES = ['CLOSED', 'EXPIRED', 'USED_UP', 'ALREADY_USED'] as const;
export type CouponIssue = (typeof COUPON_ISSUES)[number];

export const COUPON_STATES = ['OPEN', 'CLOSED', 'EXPIRED', 'USED_UP'] as const;
export type CouponState = (typeof COUPON_STATES)[number];

/** A coupon as the team sees it. */
/** Something a coupon can be for: a course, a book, or a bundle on sale (M8.2). */
export interface CouponTargetOption extends SaleTarget {
  title: string;
}

export interface Coupon {
  id: string;
  code: string;
  discount: CouponDiscount;
  target: (SaleTarget & { title: string }) | null;
  oncePerStudent: boolean;
  maxUses: number | null;
  expiresOn: string | null;
  active: boolean;
  state: CouponState;
  /** Payments accepted with it, and those still waiting for review; both count as uses. */
  accepted: number;
  waiting: number;
  createdAt: string;
  version: number;
}

/** Trying a coupon on the payment page, before any money is sent. */
export const tryCouponSchema = z.object({
  target: saleTargetSchema,
  code: couponCodeSchema,
  /** Paying for somebody else (M8.4). */
  gift: z.boolean().default(false),
});

export interface CouponQuote {
  code: string;
  /** What the student sends, and what they save. */
  pricePiasters: number;
  discountPiasters: number;
}
