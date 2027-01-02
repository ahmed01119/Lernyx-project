import { z } from 'zod';

// Cash collection at a center's desk (M5.8, D129): what a student owes for their groups, the
// receipts the desk writes, discounts, and the day's drawer.

/** A month of a monthly group, or a session attended in a per-session group. */
export const DUE_KINDS = ['MONTH', 'SESSION'] as const;
export type DueKind = (typeof DUE_KINDS)[number];

/** How the desk was paid: cash, or a transfer (InstaPay, a wallet) shown at the desk. */
export const CENTER_PAYMENT_METHODS = ['CASH', 'TRANSFER'] as const;
export type CenterPaymentMethod = (typeof CENTER_PAYMENT_METHODS)[number];

export const CENTER_PAYMENT_LIMITS = {
  /** 100,000 pounds: one receipt at most. */
  maxPiasters: 10_000_000,
  noteMax: 200,
  reasonMax: 200,
  /** Receipts listed on a student's statement, latest first. */
  shownReceipts: 50,
} as const;

const money = z
  .number('INVALID')
  .int('INVALID')
  .positive('REQUIRED')
  .max(CENTER_PAYMENT_LIMITS.maxPiasters, 'INVALID');

const reason = z
  .string('REQUIRED')
  .trim()
  .min(1, 'REQUIRED')
  .max(CENTER_PAYMENT_LIMITS.reasonMax, 'TOO_LONG');

/** Money taken from a student; it pays what they owe, oldest first, and the rest is credit. */
export const collectSchema = z.object({
  amountPiasters: money,
  method: z.enum(CENTER_PAYMENT_METHODS, 'REQUIRED'),
  /** Where it was taken; none for a center with one branch or at the owner's office. */
  branchId: z.uuid('INVALID').nullish(),
  note: z
    .string('INVALID')
    .trim()
    .max(CENTER_PAYMENT_LIMITS.noteMax, 'TOO_LONG')
    .transform((n) => n || null)
    .nullish(),
});
export type CollectRequest = z.input<typeof collectSchema>;

/** A receipt is never deleted: it is voided with a reason. */
export const voidReceiptSchema = z.object({ reason });
export type VoidReceiptRequest = z.input<typeof voidReceiptSchema>;

/**
 * What is taken off one due: all of it waives it. Zero takes a discount back. A reason is needed
 * for any discount.
 */
export const discountSchema = z
  .object({
    amountPiasters: z
      .number('INVALID')
      .int('INVALID')
      .min(0, 'INVALID')
      .max(CENTER_PAYMENT_LIMITS.maxPiasters, 'INVALID'),
    reason: z
      .string('INVALID')
      .trim()
      .max(CENTER_PAYMENT_LIMITS.reasonMax, 'TOO_LONG')
      .transform((r) => r || null)
      .nullish(),
  })
  .refine((d) => d.amountPiasters === 0 || !!d.reason, { path: ['reason'], message: 'REQUIRED' });
export type DiscountRequest = z.input<typeof discountSchema>;

export type DueStatus = 'PAID' | 'PART' | 'OPEN' | 'WAIVED';

export interface CenterDue {
  id: string;
  group: { id: string; name: string };
  kind: DueKind;
  /** The month, as YYYY-MM, for a monthly group. */
  month: string | null;
  /** The session attended, for a per-session group. */
  sessionAt: string | null;
  amountPiasters: number;
  discountPiasters: number;
  discountReason: string | null;
  /** Paid by the student's receipts, oldest due first. */
  paidPiasters: number;
  /** What is still owed. */
  leftPiasters: number;
  status: DueStatus;
}

export interface CenterReceipt {
  id: string;
  /** The center's own number for the receipt, from 1. */
  number: number;
  amountPiasters: number;
  method: CenterPaymentMethod;
  note: string | null;
  at: string;
  by: string;
  branch: string | null;
  voided: { at: string; by: string; reason: string } | null;
}

/** A student's statement at a center. */
export interface StudentAccount {
  student: { id: string; number: number; fullName: string; phone: string };
  center: string;
  /** Still owed, after the receipts. */
  owedPiasters: number;
  /** Paid ahead: used for what falls due next. */
  creditPiasters: number;
  /** Oldest first. */
  dues: CenterDue[];
  /** Latest first. */
  receipts: CenterReceipt[];
}

export interface CollectResult {
  account: StudentAccount;
  receipt: CenterReceipt;
}

/** A receipt to print at the desk, with what the student still owes after it. */
export interface PrintedReceipt {
  center: string;
  student: { number: number; fullName: string };
  receipt: CenterReceipt;
  owedPiasters: number;
  creditPiasters: number;
}
