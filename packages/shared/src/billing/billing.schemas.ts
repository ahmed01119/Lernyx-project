import { z } from 'zod';

// Platform billing contracts (M0.5: plans, subscriptions, manual payments; D24–D28).

export const PLAN_PERIODS = [1, 3, 6, 12] as const;
export type PlanPeriod = (typeof PLAN_PERIODS)[number];

export const SUBSCRIPTION_STATES = ['TRIAL', 'ACTIVE', 'GRACE', 'EXPIRED', 'NONE'] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

/** Selling and adding content stay open until the grace period ends (D26). */
export function subscriptionAllowsWrites(state: SubscriptionState): boolean {
  return state === 'TRIAL' || state === 'ACTIVE' || state === 'GRACE';
}

const limitsSchema = z.object({
  maxStudents: z.number().int().min(1).max(1_000_000),
  maxStorageGb: z.number().int().min(0).max(100_000),
  maxAssistants: z.number().int().min(0).max(1_000),
  // A platform under the teacher's own name (M2.5, D84 decision 1).
  ownPlatform: z.boolean().default(false),
  // Branches a center may keep open (M5.1, D96); teacher plans keep 0.
  maxBranches: z.number().int().min(0).max(1_000).default(0),
  // Teachers a center may have (M5.2, D97), counted apart from the rest of its staff.
  maxTeachers: z.number().int().min(0).max(1_000).default(0),
});

/** Who a plan is sold to (M5.1, D96). Set when the plan is created and never changed. */
export const PLAN_AUDIENCES = ['TEACHER', 'CENTER'] as const;
export type PlanAudience = (typeof PLAN_AUDIENCES)[number];

/** Prices in piasters (1 EGP = 100 piasters) per period in months; omit a period not offered. */
const pricesSchema = z
  .object({
    '1': z.number().int().min(0).optional(),
    '3': z.number().int().min(0).optional(),
    '6': z.number().int().min(0).optional(),
    '12': z.number().int().min(0).optional(),
  })
  .strict();

export const planVersionSchema = limitsSchema.extend({
  prices: pricesSchema,
  // Only for the trial plan.
  trialMonths: z.number().int().min(1).max(12).optional(),
});

export const createPlanSchema = planVersionSchema.extend({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'INVALID'),
  nameAr: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG'),
  nameEn: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG'),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  audience: z.enum(PLAN_AUDIENCES, 'INVALID').default('TEACHER'),
});

export const updatePlanSchema = z.object({
  nameAr: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG').optional(),
  nameEn: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG').optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const PAYMENT_METHODS = [
  'INSTAPAY',
  'VODAFONE_CASH',
  'BANK_TRANSFER',
  'CASH',
  'OTHER',
] as const;

/** The Super Admin records a teacher's transfer and the period it pays for (D28). */
export const recordSubscriptionSchema = z.object({
  planId: z.uuid('INVALID'),
  periodMonths: z
    .number()
    .int()
    .refine((p): p is PlanPeriod => (PLAN_PERIODS as readonly number[]).includes(p), 'INVALID'),
  payment: z.object({
    amountPiasters: z.number().int().min(0).max(100_000_000),
    method: z.enum(PAYMENT_METHODS, 'INVALID'),
    reference: z.string().trim().max(100).optional(),
    paidAt: z.iso.datetime({ offset: true }).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
});

export interface PlanLimits {
  maxStudents: number;
  maxStorageGb: number;
  maxAssistants: number;
  ownPlatform: boolean;
  maxBranches: number;
  maxTeachers: number;
}

export interface PlanSummary {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  isTrial: boolean;
  isActive: boolean;
  audience: PlanAudience;
  sortOrder: number;
  version: number;
  versionId: string;
  limits: PlanLimits;
  trialMonths: number | null;
  prices: Partial<Record<'1' | '3' | '6' | '12', number>>;
  activeSubscriptions: number;
}

export interface SubscriptionSummary {
  id: string;
  plan: { id: string; code: string; nameAr: string; nameEn: string; version: number };
  limits: PlanLimits;
  isTrial: boolean;
  periodMonths: number | null;
  startsAt: string;
  endsAt: string;
  graceEndsAt: string;
  canceledAt: string | null;
}

export interface PaymentSummary {
  id: string;
  subscriptionId: string;
  amountPiasters: number;
  method: (typeof PAYMENT_METHODS)[number];
  reference: string | null;
  paidAt: string;
  notes: string | null;
}

/** 80% of a limit warns, 100% blocks adding more (D64). */
export type UsageLevel = 'OK' | 'NEAR_LIMIT' | 'AT_LIMIT';

export function usageLevel(used: number, limit: number): UsageLevel {
  if (used >= limit) return 'AT_LIMIT';
  if (used >= limit * 0.8) return 'NEAR_LIMIT';
  return 'OK';
}

export interface UsageItem {
  used: number;
  limit: number;
  level: UsageLevel;
}

/** What a workspace sees about its own subscription. */
export interface WorkspaceBilling {
  state: SubscriptionState;
  current: SubscriptionSummary | null;
  next: SubscriptionSummary | null;
  usage: {
    students: UsageItem;
    assistants: UsageItem;
    storageGb: UsageItem;
    /** Centers only (M5.1): open branches against the plan's limit. */
    branches?: UsageItem;
    /** Centers only (M5.2): teachers (active and invited) against the plan's limit. */
    teachers?: UsageItem;
  };
}

/** The Super Admin's view of one workspace's subscriptions. */
export interface AdminWorkspaceBilling extends WorkspaceBilling {
  history: SubscriptionSummary[];
  payments: PaymentSummary[];
}
