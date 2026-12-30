import { z } from 'zod';
import type { SaleTarget } from './access.schemas.js';

// Paying in installments (M8.3, D113): the teacher lets a price be paid in equal parts, one every so
// many days. Each part is an ordinary transfer receipt. Access opens with the first part and lasts
// a few days past the day the next one is due, so it stops by itself when a part is late and goes on
// once it is accepted.

export const INSTALLMENTS_MIN = 2;
export const INSTALLMENTS_MAX = 6;
export const INSTALLMENT_DAYS_MIN = 7;
export const INSTALLMENT_DAYS_MAX = 90;
/** Days access goes on after a part was due and not paid. */
export const INSTALLMENT_GRACE_DAYS = 3;
/** Days before a part is due that the student is reminded. */
export const INSTALLMENT_NOTICE_DAYS = 3;
/** Plans the team's page lists at once. */
export const INSTALLMENT_LIST_MAX = 200;

/** On a price: how many parts, and the days between them. */
export const installmentTermsSchema = z.object({
  count: z
    .number()
    .int('INVALID')
    .min(INSTALLMENTS_MIN, 'TOO_LOW')
    .max(INSTALLMENTS_MAX, 'TOO_HIGH'),
  everyDays: z
    .number()
    .int('INVALID')
    .min(INSTALLMENT_DAYS_MIN, 'TOO_LOW')
    .max(INSTALLMENT_DAYS_MAX, 'TOO_HIGH'),
});
export type InstallmentTerms = z.output<typeof installmentTermsSchema>;

/** A price in equal parts of whole pounds; what is left over goes to the first. */
export function splitPrice(pricePiasters: number, count: number): number[] {
  const part = Math.floor(pricePiasters / count / 100) * 100;
  return [pricePiasters - part * (count - 1), ...Array<number>(count - 1).fill(part)];
}

/** The parts a price can be paid in now. */
export interface InstallmentOffer extends InstallmentTerms {
  /** What each part is, the first one first. */
  amounts: number[];
}

export const INSTALLMENT_PLAN_STATES = ['ACTIVE', 'DONE', 'CANCELLED'] as const;
export type InstallmentPlanState = (typeof INSTALLMENT_PLAN_STATES)[number];

export interface InstallmentPart {
  no: number;
  amountPiasters: number;
  /** A day on Egypt's calendar. */
  dueOn: string;
  paidAt: string | null;
}

/** A price being paid in parts: starts when the first part is accepted. */
export interface InstallmentPlan {
  id: string;
  target: SaleTarget & { title: string };
  state: InstallmentPlanState;
  totalPiasters: number;
  parts: InstallmentPart[];
  /** The part to pay now; null once all are paid or the plan was stopped. */
  next: InstallmentPart | null;
  /** The next part's day has passed. */
  late: boolean;
  /** The next part is so late that access has stopped. */
  paused: boolean;
  /** The last day of access if the next part is not paid. */
  stopsOn: string | null;
  /** A receipt for the next part waits for the team. */
  waiting: boolean;
  version: number;
}

export interface StudentInstallmentPlan extends InstallmentPlan {
  teacher: { slug: string; name: string };
}

export interface TeamInstallmentPlan extends InstallmentPlan {
  student: { id: string; fullName: string; phone: string | null };
}

/** Which part a receipt was for. */
export interface PaymentInstallment {
  no: number;
  count: number;
}

/** Gives the student more time for the next part; the ones after it move by as many days. */
export const postponeInstallmentSchema = z.object({
  dueOn: z.iso.date('INVALID'),
  version: z.number().int().min(1),
});
