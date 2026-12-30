import type { SaleTarget } from './access.schemas.js';
import type { CodeState } from './codes.schemas.js';

// Gifts (M8.4, D114): where the teacher allows it for a price, a student or a parent pays for
// somebody else. Accepting the receipt opens nothing for the payer: it gives them a code that works
// once, for whoever they send it to. The access counts from the day the code is used.

/** Gifts the team's page lists at once. */
export const GIFT_LIST_MAX = 200;

/** `EXPIRED`: the price's last day passed before anyone used it. */
export const GIFT_STATES = ['READY', 'USED', 'STOPPED', 'EXPIRED'] as const;
export type GiftState = (typeof GIFT_STATES)[number];

/** A payment made as a gift, for whoever paid. */
export interface PaymentGift {
  /** Null until the receipt is accepted. */
  state: GiftState | null;
  /** The code to send, `ABCD-EFGH-JKMN`, while it can be used. */
  code: string | null;
  usedAt: string | null;
}

/** A gift as the team sees it: never the code itself, which is the payer's. */
export interface TeamGift {
  id: string;
  buyer: { id: string; fullName: string; phone: string | null };
  target: SaleTarget & { title: string };
  pricePiasters: number;
  tail: string;
  state: GiftState;
  usedBy: { id: string; fullName: string } | null;
  usedAt: string | null;
  createdAt: string;
  version: number;
}

/** What became of a gift, from its code and the price's last day. */
export function giftState(code: CodeState, accessUntil: string | null, today: string): GiftState {
  if (code === 'REDEEMED') return 'USED';
  if (code === 'DISABLED') return 'STOPPED';
  return accessUntil && accessUntil < today ? 'EXPIRED' : 'READY';
}
