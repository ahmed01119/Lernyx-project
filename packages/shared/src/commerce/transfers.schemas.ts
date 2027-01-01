import { z } from 'zod';
import { normalizeEgyptianMobile, toAsciiDigits } from '../auth/identifier.js';
import type { UsageItem } from '../billing/billing.schemas.js';
import { type AccessTarget, type SaleTarget, saleTargetSchema } from './access.schemas.js';
import type { BundleItem } from './bundles.schemas.js';
import { couponCodeSchema, type CouponIssue } from './coupons.schemas.js';
import type { PaymentGift } from './gifts.schemas.js';
import {
  INSTALLMENTS_MAX,
  type PaymentInstallment,
  type StudentInstallmentPlan,
} from './installments.schemas.js';
import {
  type AccessTerms,
  PRICE_MAX_PIASTERS,
  PRICE_MIN_PIASTERS,
  type PublicPrice,
} from './pricing.schemas.js';
import { referralCodeSchema } from './referrals.schemas.js';

// Manual transfers (D8, M2.3). A student sends the money straight to the teacher (D4) with InstaPay
// or Vodafone Cash and uploads the receipt; the teacher or an assistant checks it and accepts or
// refuses it. The platform never holds the money and cannot tell that it arrived.

export const TRANSFER_METHODS = ['INSTAPAY', 'VODAFONE_CASH'] as const;
export type TransferMethod = (typeof TRANSFER_METHODS)[number];

/** Most transfer accounts one workspace keeps, closed ones included. */
export const TRANSFER_ACCOUNTS_MAX = 10;
export const TRANSFER_HOLDER_MAX = 80;
/** Largest receipt picture, after the browser has made a big photo smaller. */
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const RECEIPT_REFERENCE_MIN = 6;
export const RECEIPT_REFERENCE_MAX = 40;
export const RECEIPT_SENDER_MAX = 80;
export const RECEIPT_NOTE_MAX = 300;
/** Reviewed receipts listed at once, newest first; and a student's own payments. */
export const RECEIPT_LIST_MAX = 200;
export const MY_PAYMENTS_MAX = 50;

const INSTAPAY_ADDRESS = /^[a-z0-9][a-z0-9._-]{1,49}@instapay$/;

/**
 * A transfer account as stored: an Egyptian mobile (`01012345678`), or for InstaPay also an address
 * (`name@instapay`). Null when it is neither.
 */
export function normalizeTransferAccount(method: TransferMethod, input: string): string | null {
  const typed = input.trim();
  if (method === 'INSTAPAY' && typed.includes('@')) {
    const address = typed.toLowerCase();
    return INSTAPAY_ADDRESS.test(address) ? address : null;
  }
  const mobile = normalizeEgyptianMobile(typed);
  return mobile ? `0${mobile.slice(3)}` : null;
}

/** An operation number as typed, without spaces or dashes; null when it cannot be one. */
export function normalizeReference(input: string): string | null {
  const plain = toAsciiDigits(input).replace(/[\s-]/g, '').toUpperCase();
  const fits = plain.length >= RECEIPT_REFERENCE_MIN && plain.length <= RECEIPT_REFERENCE_MAX;
  return fits && /^[A-Z0-9]+$/.test(plain) ? plain : null;
}

const accountFields = {
  method: z.enum(TRANSFER_METHODS, 'INVALID'),
  account: z.string().trim().min(1, 'REQUIRED').max(80, 'TOO_LONG'),
  /** The name the student sees in their app before sending, to be sure it is the teacher. */
  holderName: z.string().trim().min(1, 'REQUIRED').max(TRANSFER_HOLDER_MAX, 'TOO_LONG'),
};

function normalizeAccount<T extends { method: TransferMethod; account: string }>(
  value: T,
  ctx: z.RefinementCtx,
): T {
  const account = normalizeTransferAccount(value.method, value.account);
  if (account) return { ...value, account };
  ctx.addIssue({ code: 'custom', path: ['account'], message: 'INVALID_ACCOUNT' });
  return z.NEVER;
}

export const createTransferAccountSchema = z.object(accountFields).transform(normalizeAccount);

export const updateTransferAccountSchema = z
  .object({
    ...accountFields,
    /** Students are offered open accounts only. */
    active: z.boolean(),
    version: z.number().int().min(1),
  })
  .transform(normalizeAccount);

/** An account as its owner manages it. */
export interface TransferAccount {
  id: string;
  method: TransferMethod;
  account: string;
  holderName: string;
  active: boolean;
  version: number;
}

/** An account as a student sees it, to send money to. */
export type TransferAccountOption = Pick<
  TransferAccount,
  'id' | 'method' | 'account' | 'holderName'
>;

/** The fields sent with the receipt's picture (`multipart/form-data`, so numbers come as text). */
export const submitReceiptSchema = z.object({
  kind: saleTargetSchema.shape.kind,
  targetId: saleTargetSchema.shape.id,
  /** For a bundle, the version the student saw: one changed since is refused (M8.2). */
  bundleVersion: z.coerce.number().int().min(1).optional(),
  accountId: z.uuid('REQUIRED'),
  /**
   * What the student was told to send, after any coupon: a changed price is refused, so nobody
   * agrees to it unseen.
   */
  pricePiasters: z.coerce.number().int().min(PRICE_MIN_PIASTERS).max(PRICE_MAX_PIASTERS),
  reference: z
    .string()
    .max(80, 'INVALID_REFERENCE')
    .transform((value, ctx) => {
      const plain = normalizeReference(value);
      if (plain) return plain;
      ctx.addIssue({ code: 'custom', message: value.trim() ? 'INVALID_REFERENCE' : 'REQUIRED' });
      return z.NEVER;
    }),
  sender: z.string().trim().min(3, 'REQUIRED').max(RECEIPT_SENDER_MAX, 'TOO_LONG'),
  coupon: couponCodeSchema.optional(),
  /** Paying one part (M8.3), and for the first one the terms the student agreed to. */
  installmentNo: z.coerce.number().int().min(1).max(INSTALLMENTS_MAX).optional(),
  installmentCount: z.coerce.number().int().optional(),
  installmentDays: z.coerce.number().int().optional(),
  /** Paying for somebody else (M8.4): accepting it gives the payer a code to send. */
  gift: z.literal('true').optional(),
  /**
   * The invitation the student came with (M8.5). One that means nothing is ignored: the money has
   * already been sent.
   */
  referral: referralCodeSchema.optional().catch(undefined),
});

export const PAYMENT_STATES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

export const REJECT_REASONS = ['AMOUNT_SHORT', 'UNCLEAR', 'NOT_RECEIVED', 'OTHER'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const rejectReceiptSchema = z
  .object({
    version: z.number().int().min(1),
    reason: z.enum(REJECT_REASONS, 'REQUIRED'),
    /** The student reads it. */
    note: z.string().trim().max(RECEIPT_NOTE_MAX, 'TOO_LONG').optional(),
  })
  .refine((v) => v.reason !== 'OTHER' || !!v.note, { path: ['note'], message: 'REQUIRED' });

interface PaymentTarget extends SaleTarget {
  title: string;
}

/** The coupon a payment was made with (M8.1). */
export interface PaymentCoupon {
  code: string;
  discountPiasters: number;
}

/** A student's own payment. The price and access are those in force when it was sent. */
export interface StudentPayment {
  id: string;
  target: PaymentTarget;
  /** What a bundle held when it was paid for; empty for a course or a book. */
  items: BundleItem[];
  teacher: { slug: string; name: string };
  /** What was to be sent, after the coupon's discount. */
  pricePiasters: number;
  coupon: PaymentCoupon | null;
  installment: PaymentInstallment | null;
  /** Null when the payer bought it for themselves. */
  gift: PaymentGift | null;
  access: AccessTerms;
  method: TransferMethod;
  paidTo: string;
  reference: string;
  state: PaymentState;
  rejectReason: RejectReason | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  version: number;
}

/**
 * Whether a transfer can be made now. The student hears it before sending money:
 * - `NOT_OFFERED`: not for sale, or the teacher has no open account;
 * - `UNAVAILABLE`: the teacher's plan ended or is full for a new student (the reason is theirs);
 * - `HELD`: the access they have is already as long;
 * - `STUDENTS_ONLY`: a teacher's or assistant's account; a gift may be paid for by a parent too.
 */
export const CHECKOUT_STATES = [
  'OPEN',
  'NOT_OFFERED',
  'UNAVAILABLE',
  'HELD',
  'STUDENTS_ONLY',
] as const;
export type CheckoutState = (typeof CHECKOUT_STATES)[number];

/** One thing in a bundle, for the student about to buy it. */
export interface CheckoutItem extends AccessTarget {
  title: string;
  /** What they have now; null: nothing. */
  held: { endsOn: string | null } | null;
  /** False when paying would give them nothing. */
  adds: boolean;
  /** All it adds is a newer edition of the book; the last day stays (M9.2). */
  newEdition: boolean;
}

/** What the payment page shows a signed-in student. */
export interface TransferCheckout {
  state: CheckoutState;
  /** Paying for somebody else (M8.4): what the payer holds does not matter. */
  gift: boolean;
  target: PaymentTarget;
  teacher: { slug: string; name: string };
  price: PublicPrice | null;
  /** The student holds the book, and paying gives them its newer edition only (M9.2). */
  newEdition: boolean;
  /** What is in a bundle, and its version; empty and null for a course or a book. */
  items: CheckoutItem[];
  bundleVersion: number | null;
  /** Whether some coupon works on it now, so the page offers a place to type one. */
  coupons: boolean;
  /**
   * The plan being paid (M8.3): then `price` is its next part, and nothing else of the target can be
   * bought until it is done.
   */
  plan: StudentInstallmentPlan | null;
  /** Empty unless the state is `OPEN`. */
  accounts: TransferAccountOption[];
  /** The student's last payment for this course or book, if any. */
  latest: StudentPayment | null;
}

/** A receipt in the review list. */
export interface ReceiptItem {
  id: string;
  student: { id: string; fullName: string };
  target: PaymentTarget;
  pricePiasters: number;
  installment: PaymentInstallment | null;
  /** Paid for somebody else (M8.4): accepting it gives a code. */
  gift: boolean;
  method: TransferMethod;
  state: PaymentState;
  createdAt: string;
  reviewedAt: string | null;
}

/** Another receipt that looks like this one. */
export interface ReceiptMatch {
  id: string;
  /** Same operation number, or a picture almost the same. */
  why: 'REFERENCE' | 'IMAGE';
  student: { id: string; fullName: string };
  target: PaymentTarget;
  state: PaymentState;
  createdAt: string;
}

/** A receipt as its reviewer sees it. */
export interface ReceiptDetail extends Omit<ReceiptItem, 'student'> {
  student: { id: string; fullName: string; phone: string | null; email: string | null };
  access: AccessTerms;
  /** `issue`: the coupon no longer worked when the receipt came (M8.1); the reviewer decides. */
  coupon: (PaymentCoupon & { issue: CouponIssue | null }) | null;
  paidTo: string;
  sender: string;
  reference: string;
  /** Short-lived address of the picture. */
  imageUrl: string;
  /** What the student holds now; null: nothing. */
  held: { endsOn: string | null } | null;
  /** What is in the bundle paid for, and what the student holds of it now (M8.2). */
  items: (BundleItem & { held: { endsOn: string | null } | null })[];
  matches: ReceiptMatch[];
  rejectReason: RejectReason | null;
  reviewNote: string | null;
  reviewedBy: string | null;
  version: number;
}

/** For the review page and the count in the menu. */
export interface ReceiptSummary {
  pending: number;
  /** Active students against the plan's limit: past it, new students cannot be accepted. */
  students: UsageItem;
}
