import { z } from 'zod';
import { type CouponDiscount, couponDiscountSchema } from './coupons.schemas.js';

// Referrals (M8.5, D115): where the teacher turns them on, a student invites a friend with a link of
// their own. When the friend's first receipt is accepted, the inviter gets a coupon only they can
// use. The discount comes out of the teacher's price (D4); no money moves.

export const REFERRAL_DAYS_MIN = 7;
export const REFERRAL_DAYS_MAX = 365;
export const REFERRAL_REWARDS_MAX = 1000;
/** Invitations the team's page lists at once. */
export const REFERRAL_LIST_MAX = 200;
/** How long a browser remembers whose link it opened. */
export const REFERRAL_KEPT_DAYS = 30;
/** Letters and digits in an invitation's code, and in the coupon it earns. */
export const REFERRAL_CODE_LENGTH = 8;

/** The code in an invitation's link. */
export const referralCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{8}$/, 'INVALID');

export const saveReferralProgramSchema = z.object({
  active: z.boolean(),
  discount: couponDiscountSchema,
  /** Days the inviter has to use the coupon, after the day they get it. */
  couponDays: z
    .number('INVALID')
    .int('INVALID')
    .min(REFERRAL_DAYS_MIN, 'TOO_LOW')
    .max(REFERRAL_DAYS_MAX, 'TOO_HIGH'),
  /** Coupons one student can earn in all; null: no limit. */
  maxRewards: z
    .number('INVALID')
    .int('INVALID')
    .min(1, 'TOO_LOW')
    .max(REFERRAL_REWARDS_MAX, 'TOO_HIGH')
    .nullable(),
  /** 0 the first time. */
  version: z.number().int().min(0),
});

export type ReferralProgram = z.output<typeof saveReferralProgramSchema>;

/**
 * - `WAITING`: the friend sent a receipt; none is accepted yet;
 * - `READY`, `USED`, `EXPIRED`, `STOPPED`: the inviter's coupon;
 * - `NO_REWARD`: accepted when the inviter had earned all they could, or was banned.
 */
export const REFERRAL_STATES = [
  'WAITING',
  'READY',
  'USED',
  'EXPIRED',
  'STOPPED',
  'NO_REWARD',
] as const;
export type ReferralState = (typeof REFERRAL_STATES)[number];

/** One invitation as the team sees it. */
export interface TeamReferral {
  id: string;
  inviter: { id: string; fullName: string };
  friend: { id: string; fullName: string };
  discount: CouponDiscount;
  state: ReferralState;
  /** The coupon's last day. */
  expiresOn: string | null;
  createdAt: string;
}

export interface ReferralBoard {
  /** Null until it is set up. */
  program: ReferralProgram | null;
  items: TeamReferral[];
}

/** A coupon a student earned. */
export interface EarnedCoupon {
  code: string;
  discount: CouponDiscount;
  expiresOn: string;
  state: Extract<ReferralState, 'READY' | 'USED' | 'EXPIRED' | 'STOPPED'>;
}

/** Inviting friends to one teacher, for a student of theirs. Friends are counted, never named. */
export interface StudentInvite {
  teacher: { slug: string; name: string };
  /** Null while the teacher does not offer it: only coupons already earned are shown. */
  offer: {
    code: string;
    discount: CouponDiscount;
    couponDays: number;
    /** Coupons they can still earn; null: no limit. */
    left: number | null;
  } | null;
  /** Friends whose first receipt was accepted, and those still waiting for that. */
  joined: number;
  waiting: number;
  coupons: EarnedCoupon[];
}
