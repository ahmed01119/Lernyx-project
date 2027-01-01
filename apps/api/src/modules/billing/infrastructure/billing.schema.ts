import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Platform billing: what teachers pay the platform (section 8.2, D24–D28, D41 W7).

/** Who a plan is sold to (M5.1, D96). */
export const planAudience = pgEnum('plan_audience', ['TEACHER', 'CENTER']);

/** Plans are created by the Super Admin (D25); only the free trials are seeded. */
export const platformPlans = pgTable('platform_plans', {
  id: primaryId(),
  code: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  isTrial: boolean().notNull().default(false),
  audience: planAudience().notNull().default('TEACHER'),
  // Offered for new subscriptions; existing subscriptions are unaffected.
  isActive: boolean().notNull().default(true),
  sortOrder: integer().notNull().default(0),
  ...timestamps,
});

/** Prices in piasters per period, keyed by number of months: { "1": 50000, "12": 500000 }. */
export type PlanPrices = Partial<Record<'1' | '3' | '6' | '12', number>>;

/**
 * Limits and prices as they were when a subscription was sold (W7 grandfathering): editing a
 * plan creates a new version; running subscriptions keep theirs until they end.
 */
export const platformPlanVersions = pgTable(
  'platform_plan_versions',
  {
    id: primaryId(),
    planId: uuid()
      .notNull()
      .references(() => platformPlans.id, { onDelete: 'restrict' }),
    version: integer().notNull(),
    maxStudents: integer().notNull(),
    maxStorageGb: integer().notNull(),
    maxAssistants: integer().notNull(),
    // A platform under the teacher's own name (M2.5, D84).
    ownPlatform: boolean().notNull().default(false),
    // Branches a center may keep open (M5.1).
    maxBranches: integer().notNull().default(0),
    // Teachers a center may have (M5.2), apart from its other staff.
    maxTeachers: integer().notNull().default(0),
    // Trial length; null for paid plans (their length is the period bought).
    trialMonths: integer(),
    prices: jsonb().$type<PlanPrices>().notNull().default({}),
    createdByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.planId, t.version),
    index('platform_plan_versions_created_by')
      .on(t.createdByUserId)
      .where(sql`${t.createdByUserId} is not null`),
  ],
);

/**
 * A period of service. The status is derived from the dates (TRIAL / ACTIVE / GRACE / EXPIRED),
 * so nothing has to run at midnight. The current subscription is the latest one that has
 * started; a downgrade or renewal is a row that starts when the current one ends.
 */
export const workspaceSubscriptions = pgTable(
  'workspace_subscriptions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    planVersionId: uuid()
      .notNull()
      .references(() => platformPlanVersions.id, { onDelete: 'restrict' }),
    isTrial: boolean().notNull().default(false),
    periodMonths: integer(),
    startsAt: timestamptz().notNull(),
    endsAt: timestamptz().notNull(),
    // After `ends_at`, selling and adding content stay open this many days (D26).
    graceDays: integer().notNull().default(7),
    // A scheduled subscription replaced by an upgrade before it started.
    canceledAt: timestamptz(),
    createdByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.startsAt.desc()),
    index().on(t.planVersionId),
    index('workspace_subscriptions_created_by')
      .on(t.createdByUserId)
      .where(sql`${t.createdByUserId} is not null`),
  ],
);

export const paymentMethod = pgEnum('platform_payment_method', [
  'INSTAPAY',
  'VODAFONE_CASH',
  'BANK_TRANSFER',
  'CASH',
  'OTHER',
]);

/** Payments recorded by hand by the Super Admin (D28) until a payment gateway exists. */
export const workspaceSubscriptionPayments = pgTable(
  'workspace_subscription_payments',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    subscriptionId: uuid()
      .notNull()
      .references(() => workspaceSubscriptions.id, { onDelete: 'restrict' }),
    amountPiasters: integer().notNull(),
    method: paymentMethod().notNull(),
    reference: text(),
    paidAt: timestamptz().notNull(),
    notes: text(),
    recordedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.paidAt.desc()),
    index().on(t.subscriptionId),
    index().on(t.recordedByUserId),
  ],
);

export type PlanRow = typeof platformPlans.$inferSelect;
export type PlanVersionRow = typeof platformPlanVersions.$inferSelect;
export type SubscriptionRow = typeof workspaceSubscriptions.$inferSelect;
export type PaymentRow = typeof workspaceSubscriptionPayments.$inferSelect;
