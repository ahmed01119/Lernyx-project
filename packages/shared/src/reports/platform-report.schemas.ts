import type { PAYMENT_METHODS, SubscriptionState } from '../billing/billing.schemas.js';
import type { WorkspaceStatus } from '../workspaces/workspace.schemas.js';
import type { ReportBucket, ReportPoint, SalesBySource } from './report.schemas.js';

// The Super Admin's platform reports (M4.5c, D95): growth, activity, teachers, revenue and
// renewals. Reports over a period are kept 5 minutes in Redis; renewals are counted every time.

export const PLATFORM_REPORT_LIMITS = {
  /** Seconds a report is kept in Redis. */
  cacheSeconds: 300,
  /** Renewals: paid time or trials ending within this many days. */
  renewalDays: 30,
} as const;

/**
 * Students: accounts now, opened in the period (per day or month), and active in it (watched a
 * lesson, sent an exam or an assignment, or asked for help). Teachers: applications sent,
 * approved and rejected in the period, and workspaces by state now.
 */
export interface PlatformGrowth {
  students: number;
  added: number;
  active: number;
  bucket: ReportBucket;
  addedSeries: ReportPoint[];
  teachers: { applied: number; approved: number; rejected: number };
  workspaces: Record<WorkspaceStatus, number>;
}

export const ACTIVITY_METRICS = ['WATCHERS', 'EXAMS', 'HAND_INS', 'HELP', 'REVIEWS'] as const;
export type ActivityMetric = (typeof ACTIVITY_METRICS)[number];

/** One kind of activity: in all, and per day or month. WATCHERS counts students, not visits. */
export interface ActivitySeries {
  metric: ActivityMetric;
  total: number;
  series: ReportPoint[];
}

export interface PlatformActivity {
  bucket: ReportBucket;
  metrics: ActivitySeries[];
}

/** A teacher's numbers. `lastActiveAt`: a student's last action there in the period. */
export interface PlatformTeacher {
  id: string;
  name: string;
  slug: string;
  status: WorkspaceStatus;
  owner: string;
  students: number;
  added: number;
  active: number;
  storageBytes: number;
  /** Null with no plan in force. */
  storageLimitBytes: number | null;
  plan: { name: { ar: string; en: string }; state: SubscriptionState; endsAt: string } | null;
  lastActiveAt: string | null;
}

export interface PlatformTeachers {
  teachers: PlatformTeacher[];
}

export type PlatformPaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A plan: teacher workspaces on it now, and what was paid for it in the period. */
export interface RevenueByPlan {
  id: string;
  name: { ar: string; en: string };
  workspaces: number;
  count: number;
  piasters: number;
}

export interface RevenueByMethod {
  method: PlatformPaymentMethod;
  count: number;
  piasters: number;
}

/**
 * What teachers paid the platform in the period (by the recorded paid date), and teachers' sales
 * to their students as platform totals only, never per teacher (D95 decision 11).
 * `newPaid`: payments for a workspace's first paid subscription; `renewals`: for a later one.
 */
export interface PlatformRevenue {
  bucket: ReportBucket;
  payments: { count: number; piasters: number; series: ReportPoint[] };
  newPaid: number;
  renewals: number;
  /** Teacher workspaces by their subscription's state now. */
  states: Record<SubscriptionState, number>;
  plans: RevenueByPlan[];
  methods: RevenueByMethod[];
  sales: {
    sources: SalesBySource[];
    /** Student transfers waiting for a team's review now. */
    pending: number;
    /** Approved transfers' money, per day or month. */
    series: ReportPoint[];
  };
}

/** A workspace whose paid time or trial ends soon, or that is in its grace days. */
export interface PlatformRenewal {
  id: string;
  name: string;
  slug: string;
  owner: string;
  state: 'TRIAL' | 'ACTIVE' | 'GRACE';
  plan: { ar: string; en: string };
  endsAt: string;
  graceEndsAt: string;
}

/** Grace first, then by end date. Workspaces with a renewal already scheduled are left out. */
export interface PlatformRenewals {
  renewals: PlatformRenewal[];
}
