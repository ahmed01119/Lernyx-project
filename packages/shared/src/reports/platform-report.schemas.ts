import type { SubscriptionState } from '../billing/billing.schemas.js';
import type { WorkspaceStatus } from '../workspaces/workspace.schemas.js';
import type { ReportBucket, ReportPoint } from './report.schemas.js';

// The Super Admin's platform reports (M4.5c, D95): growth, activity and teachers over a period,
// kept 5 minutes in Redis, with a teachers sheet.

export const PLATFORM_REPORT_LIMITS = {
  /** Seconds a report is kept in Redis. */
  cacheSeconds: 300,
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
