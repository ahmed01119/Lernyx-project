import {
  type AccessTerms,
  INSTALLMENT_GRACE_DAYS,
  type InstallmentOffer,
  type InstallmentTerms,
  PRICE_MIN_PIASTERS,
  splitPrice,
} from '@edu/shared';
import { addDays } from './access-terms.js';

/** The day each part is due, the first today. */
export function dueDays(today: string, { count, everyDays }: InstallmentTerms): string[] {
  return Array.from({ length: count }, (_, i) => addDays(today, i * everyDays));
}

/**
 * The parts a price can be paid in today, or null: every part must be due before the access it pays
 * for ends, and be a price of its own.
 */
export function offerOf(
  pricePiasters: number,
  access: AccessTerms,
  terms: InstallmentTerms | null,
  today: string,
): InstallmentOffer | null {
  if (!terms) return null;
  const amounts = splitPrice(pricePiasters, terms.count);
  if (amounts.some((a) => a < PRICE_MIN_PIASTERS)) return null;
  const last = dueDays(today, terms).at(-1)!;
  if (access.kind === 'UNTIL_DATE' && last > access.until) return null;
  if (access.kind === 'DAYS' && last >= addDays(today, access.days)) return null;
  return { ...terms, amounts };
}

/**
 * The last day of access while `nextDue` is still to be paid (null: all is paid): a few days past
 * it, never past the end bought. Someone who pays late still gets those days from today.
 */
export function openUntil(
  end: string | null,
  nextDue: string | null,
  today: string,
): string | null {
  if (!nextDue) return end;
  const until = addDays(nextDue > today ? nextDue : today, INSTALLMENT_GRACE_DAYS);
  return end !== null && end < until ? end : until;
}

/** Whether `a` lasts longer than `b`; null never ends. */
export function lastsLonger(a: string | null, b: string | null): boolean {
  return b !== null && (a === null || a > b);
}

interface SplitColumns {
  installmentCount: number | null;
  installmentDays: number | null;
}

/** A product's installment columns as the terms the API speaks, and back. */
export function splitOf(row: SplitColumns): InstallmentTerms | null {
  return row.installmentCount && row.installmentDays
    ? { count: row.installmentCount, everyDays: row.installmentDays }
    : null;
}
export function splitColumns(terms: InstallmentTerms | null): SplitColumns {
  return { installmentCount: terms?.count ?? null, installmentDays: terms?.everyDays ?? null };
}
