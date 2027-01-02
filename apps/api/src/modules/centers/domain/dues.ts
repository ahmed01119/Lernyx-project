import type { DueStatus } from '@edu/shared';

/** What a due needs to be paid (M5.8, D129). */
export interface Payable {
  amountPiasters: number;
  discountPiasters: number;
}

export type Paid<T> = T & { paidPiasters: number; leftPiasters: number; status: DueStatus };

/**
 * Pays `dues` (oldest first) from everything a student paid, the oldest first, so a new receipt
 * never has to say what it is for. What is left after the last due is credit for the next one.
 */
export function allocate<T extends Payable>(
  dues: readonly T[],
  paidPiasters: number,
): { dues: Paid<T>[]; owedPiasters: number; creditPiasters: number } {
  let money = paidPiasters;
  let owed = 0;
  const rows = dues.map((due): Paid<T> => {
    const net = due.amountPiasters - due.discountPiasters;
    const paid = Math.min(net, money);
    money -= paid;
    owed += net - paid;
    const status: DueStatus =
      net === 0 ? 'WAIVED' : paid === net ? 'PAID' : paid > 0 ? 'PART' : 'OPEN';
    return { ...due, paidPiasters: paid, leftPiasters: net - paid, status };
  });
  return { dues: rows, owedPiasters: owed, creditPiasters: money };
}
