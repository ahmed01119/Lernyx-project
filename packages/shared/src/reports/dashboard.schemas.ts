import type { ReportPoint } from './report.schemas.js';

// The team's console home (M4.5b-1, D95): figures by permission, kept 60 seconds, and the
// member's work waiting today, counted on every visit.

export const DASHBOARD_LIMITS = {
  /** Seconds the figures are kept in Redis. */
  cacheSeconds: 60,
  /** Days of the students and engagement cards. */
  days: 7,
  /** Days ahead the deadlines card looks. */
  deadlineDays: 7,
  /** Deadlines shown on the card. */
  deadlines: 6,
} as const;

/** Holders now, new students in the last days and one bar per day (`reports.view`). */
export interface DashboardStudents {
  holders: number;
  added: number;
  series: ReportPoint[];
}

/** Holders now, and how many of them watched a lesson in the last days (`reports.view`). */
export interface DashboardEngagement {
  holders: number;
  watched: number;
}

/** Approved transfers: this month so far, and the same days of last month. */
export interface DashboardMoney {
  month: { piasters: number; count: number };
  before: { piasters: number; count: number };
  /** Days of this month counted, today included. */
  days: number;
}

/** An exam closing, or an assignment due, in the next days. */
export interface DashboardDeadline {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  course: { id: string; title: string };
  at: string;
  /** Holders of the course now, and how many of them sent it. */
  holders: number;
  sent: number;
}

export const WORK_KINDS = [
  'HELP_MINE',
  'HELP_WAITING',
  'TRANSFERS',
  'ANSWERS',
  'HAND_INS',
  'FOLLOWUP_MINE',
  'FOLLOWUP_NEW',
] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** One kind of work waiting, and since when the oldest of it waits. */
export interface WorkItem {
  kind: WorkKind;
  count: number;
  since: string | null;
}

/**
 * The console home. A part is null when the member lacks its permission; `work` lists only the
 * kinds with something waiting, and is null when the member may see none of them.
 */
export interface WorkspaceDashboard {
  students: DashboardStudents | null;
  engagement: DashboardEngagement | null;
  money: DashboardMoney | null;
  deadlines: DashboardDeadline[] | null;
  work: WorkItem[] | null;
}
