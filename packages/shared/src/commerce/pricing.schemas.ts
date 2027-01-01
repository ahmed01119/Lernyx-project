import { z } from 'zod';
import {
  type InstallmentOffer,
  type InstallmentTerms,
  installmentTermsSchema,
} from './installments.schemas.js';

// Prices and access terms (M2.1, D29): what a course or book costs and how long a buyer keeps it.
// Money is in piasters (integers), as everywhere else. Each teacher collects their own money (D4).

/** How long a buyer keeps access: until a set day, a number of days from buying, or always. */
export const ACCESS_KINDS = ['UNTIL_DATE', 'DAYS', 'FOREVER'] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];

/** 1 to 100,000 pounds. Prices are set in whole pounds in the console. */
export const PRICE_MIN_PIASTERS = 100;
export const PRICE_MAX_PIASTERS = 10_000_000;
/** Longest access counted in days (three years). */
export const ACCESS_DAYS_MAX = 1095;

export type AccessTerms =
  { kind: 'UNTIL_DATE'; until: string } | { kind: 'DAYS'; days: number } | { kind: 'FOREVER' };

export const accessTermsSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('UNTIL_DATE'), until: z.iso.date('INVALID') }),
    z.object({
      kind: z.literal('DAYS'),
      days: z.number().int('INVALID').min(1, 'INVALID').max(ACCESS_DAYS_MAX, 'TOO_MANY'),
    }),
    z.object({ kind: z.literal('FOREVER') }),
  ],
  'INVALID',
);

/** Set or change a price. `version` is needed once a price exists (section 9.5). */
export const setPriceSchema = z.object({
  pricePiasters: z
    .number()
    .int('INVALID')
    .min(PRICE_MIN_PIASTERS, 'TOO_LOW')
    .max(PRICE_MAX_PIASTERS, 'TOO_HIGH'),
  access: accessTermsSchema,
  /** Null or left out: paid at once only (M8.3). */
  installments: installmentTermsSchema.nullable().default(null),
  /** Others may pay for it as a gift (M8.4); off unless the teacher turns it on. */
  giftable: z.boolean().default(false),
  version: z.number().int().min(1).optional(),
});

/** A course's or book's price as the team sees it. `onSale` is false once the price is removed. */
export interface Pricing {
  pricePiasters: number;
  access: AccessTerms;
  installments: InstallmentTerms | null;
  giftable: boolean;
  onSale: boolean;
  version: number;
  updatedAt: string;
}

/** What visitors see: the price and how long access lasts. */
export interface PublicPrice {
  pricePiasters: number;
  access: AccessTerms;
  /** Present while the price can be paid in parts (M8.3). */
  installments?: InstallmentOffer;
  /** Present while it can be bought as a gift (M8.4). */
  giftable?: true;
}

/** Today in Egypt as YYYY-MM-DD: access dates are days on Egypt's calendar. */
export function cairoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
