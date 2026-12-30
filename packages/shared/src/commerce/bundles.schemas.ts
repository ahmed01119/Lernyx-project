import { z } from 'zod';
import type {
  PublicBookCard,
  PublicCourseCard,
  PublicTeacherSummary,
} from '../public-page/public-page.schemas.js';
import { type AccessTarget, accessTargetSchema } from './access.schemas.js';
import type { InstallmentTerms } from './installments.schemas.js';
import { type AccessTerms, type PublicPrice, setPriceSchema } from './pricing.schemas.js';

// Bundles (M8.2, D112): several courses and books of one teacher sold together at one price. What
// a student buys is fixed when they send the receipt, whatever the teacher changes afterwards.

export const BUNDLE_ITEMS_MIN = 2;
export const BUNDLE_ITEMS_MAX = 20;
export const BUNDLE_TITLE_MAX = 120;
export const BUNDLE_DESCRIPTION_MAX = 1000;
/** Bundles one workspace keeps, stopped ones included; all are listed at once. */
export const BUNDLES_MAX = 100;

export const createBundleSchema = z.object({
  title: z.string().trim().min(3, 'TOO_SHORT').max(BUNDLE_TITLE_MAX, 'TOO_LONG'),
  description: z.string().trim().max(BUNDLE_DESCRIPTION_MAX, 'TOO_LONG').nullable(),
  /** In the order students see them. */
  items: z
    .array(accessTargetSchema)
    .min(BUNDLE_ITEMS_MIN, 'TOO_FEW')
    .max(BUNDLE_ITEMS_MAX, 'TOO_MANY')
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, 'INVALID'),
  pricePiasters: setPriceSchema.shape.pricePiasters,
  /** One rule for everything in the bundle. */
  access: setPriceSchema.shape.access,
  installments: setPriceSchema.shape.installments,
  giftable: setPriceSchema.shape.giftable,
});

export const updateBundleSchema = createBundleSchema.extend({
  onSale: z.boolean(),
  version: z.number().int().min(1),
});

/**
 * - `INCOMPLETE`: something in it is not published now, so students do not see the bundle;
 * - `ENDED`: its access ends on a day already past.
 */
export const BUNDLE_STATES = ['ON_SALE', 'STOPPED', 'INCOMPLETE', 'ENDED'] as const;
export type BundleState = (typeof BUNDLE_STATES)[number];

export interface BundleItem extends AccessTarget {
  title: string;
}

/** A bundle as the team sees it. */
export interface Bundle {
  id: string;
  title: string;
  description: string | null;
  /** `live`: published now. */
  items: (BundleItem & { live: boolean })[];
  pricePiasters: number;
  /** What its items cost one by one; null when one of them has no price of its own. */
  separatePiasters: number | null;
  access: AccessTerms;
  installments: InstallmentTerms | null;
  giftable: boolean;
  onSale: boolean;
  state: BundleState;
  /** Receipts accepted for it. */
  sold: number;
  version: number;
}

/** A bundle on a teacher's page. Only bundles that can be bought now show. */
export interface PublicBundleCard {
  id: string;
  title: string;
  description: string | null;
  items: BundleItem[];
  price: PublicPrice;
  separatePiasters: number | null;
}

/** A bundle's own page, /t/:slug/p/:bundleId. */
export interface PublicBundle extends PublicBundleCard {
  courses: PublicCourseCard[];
  books: PublicBookCard[];
  teacher: PublicTeacherSummary;
  /** Can be paid for by transfer (M2.3). */
  transfer: boolean;
}
