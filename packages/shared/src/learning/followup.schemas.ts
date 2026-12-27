import { z } from 'zod';

// Student follow-up (M4.4a, D91 decision 4): preset alert rules whose numbers the teacher sets,
// worked out by the worker every morning, and the team's follow-up list with calls and notes.

/**
 * The preset rules. HELP_WAITING is about the team, not the student: it sends a notification and
 * never shows in the follow-up list.
 */
export const ALERT_RULES = [
  'INACTIVE',
  'BEHIND',
  'MISSED_EXAM',
  'LOW_SCORE',
  'ACCESS_ENDING',
  'HELP_WAITING',
] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

/** Rules that put a student in the follow-up list. */
export const STUDENT_ALERT_RULES = ALERT_RULES.filter(
  (r): r is Exclude<AlertRule, 'HELP_WAITING'> => r !== 'HELP_WAITING',
);
export type StudentAlertRule = (typeof STUDENT_ALERT_RULES)[number];

/** Each rule's number: its unit, allowed range and default. MISSED_EXAM has none. */
export const ALERT_RULE_LIMITS = {
  INACTIVE: { unit: 'days', min: 2, max: 60, default: 7 },
  BEHIND: { unit: 'lessons', min: 1, max: 30, default: 3 },
  MISSED_EXAM: null,
  LOW_SCORE: { unit: 'percent', min: 10, max: 95, default: 50 },
  ACCESS_ENDING: { unit: 'days', min: 1, max: 30, default: 5 },
  HELP_WAITING: { unit: 'hours', min: 1, max: 168, default: 24 },
} as const satisfies Record<
  AlertRule,
  {
    unit: 'days' | 'lessons' | 'percent' | 'hours';
    min: number;
    max: number;
    default: number;
  } | null
>;

export const FOLLOWUP_LIMITS = {
  /** A new lesson counts as missed once the student could watch it for this many days. */
  behindGraceDays: 3,
  /** Missed exams and low marks look back this many days. */
  lookBackDays: 30,
  /** Characters in a call note. */
  note: 1000,
  /** Characters in the reason an alert is dismissed. */
  reason: 300,
  /** Calls shown in a student's follow-up history. */
  history: 30,
} as const;

export const FOLLOWUP_PAGE_SIZE = 20;

export interface AlertRuleSetting {
  rule: AlertRule;
  enabled: boolean;
  /** Null for MISSED_EXAM. */
  value: number | null;
}

/** The whole set: every rule once, in ALERT_RULES order. */
export const alertRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        rule: z.enum(ALERT_RULES),
        enabled: z.boolean(),
        value: z.number().int().nullable(),
      }),
    )
    .length(ALERT_RULES.length)
    .superRefine((rules, ctx) => {
      if (new Set(rules.map((r) => r.rule)).size !== ALERT_RULES.length) {
        ctx.addIssue({ code: 'custom', message: 'INVALID' });
      }
      rules.forEach((r, i) => {
        const limit = ALERT_RULE_LIMITS[r.rule];
        const ok = limit
          ? r.value !== null && r.value >= limit.min && r.value <= limit.max
          : r.value === null;
        if (!ok) ctx.addIssue({ code: 'custom', message: 'INVALID', path: [i, 'value'] });
      });
    }),
});

export const ALERT_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** What the rule found, for its words; only the keys of its rule are set. */
export interface AlertDetails {
  /** INACTIVE: days since the last lesson watched (or since the course was given). ACCESS_ENDING:
   * days left. */
  days?: number;
  /** INACTIVE: never watched a lesson of the course. */
  never?: boolean;
  /** BEHIND: lessons out and not finished. */
  count?: number;
  /** LOW_SCORE: best mark in percent. */
  percent?: number;
  /** MISSED_EXAM, LOW_SCORE: the exam or assignment. */
  title?: string;
  /** LOW_SCORE: the item is an exam, so it can be given an extra attempt (M4.4b). */
  exam?: boolean;
  /** ACCESS_ENDING: the last day (YYYY-MM-DD, Cairo). */
  endsOn?: string;
}

export interface FollowupAlert {
  id: string;
  rule: StudentAlertRule;
  status: AlertStatus;
  course: { id: string; title: string } | null;
  /** MISSED_EXAM, LOW_SCORE: the exam or assignment (M4.4b, for an extra attempt). */
  itemId: string | null;
  details: AlertDetails;
  openedAt: string;
  closedAt: string | null;
  /** Null when it closed by itself (the cause went away). */
  closedBy: { id: string; name: string } | null;
  reason: string | null;
}

export const CONTACT_METHODS = ['CALL', 'WHATSAPP', 'MESSAGE'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];
export const CONTACT_OUTCOMES = ['REACHED', 'NO_ANSWER', 'PROMISED'] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];

export interface FollowupContact {
  id: string;
  method: ContactMethod;
  outcome: ContactOutcome;
  note: string | null;
  nextAt: string | null;
  by: { id: string; name: string };
  at: string;
}

/** One student in the follow-up list. */
export interface FollowupStudent {
  student: { id: string; name: string; phone: string | null; email: string | null };
  /** Open alerts, newest first. */
  alerts: FollowupAlert[];
  lastWatchedAt: string | null;
  holder: { id: string; name: string } | null;
  /** The next call the team set; due once it has passed. */
  nextAt: string | null;
  lastContact: FollowupContact | null;
}

export interface FollowupDetail extends FollowupStudent {
  contacts: FollowupContact[];
  /** Alerts closed in the last 30 days, newest first. */
  closed: FollowupAlert[];
}

/** ALL: every student to follow up. MINE: those the member holds. DUE: a call due now. */
export const FOLLOWUP_TABS = ['ALL', 'MINE', 'DUE'] as const;
export type FollowupTab = (typeof FOLLOWUP_TABS)[number];

export const followupQuerySchema = z.object({
  tab: z.enum(FOLLOWUP_TABS).default('ALL'),
  rule: z.enum(STUDENT_ALERT_RULES).optional(),
  courseId: z.uuid('INVALID').optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export interface FollowupPage {
  data: FollowupStudent[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<FollowupTab, number>;
}

export const followupContactSchema = z.object({
  method: z.enum(CONTACT_METHODS),
  outcome: z.enum(CONTACT_OUTCOMES),
  note: z
    .string()
    .trim()
    .max(FOLLOWUP_LIMITS.note, 'TOO_LONG')
    .transform((s) => s || null)
    .nullable()
    .default(null),
  /** The next call, within a year. Leaving it out clears the one set before. */
  nextAt: z.iso
    .datetime({ offset: true, error: 'INVALID' })
    .refine((at) => {
      const t = Date.parse(at);
      // A few minutes back are allowed for a clock that runs slow.
      return t > Date.now() - 10 * 60_000 && t < Date.now() + 366 * 86_400_000;
    }, 'INVALID')
    .nullable()
    .default(null),
});

export const alertCloseSchema = z
  .object({
    alertIds: z.array(z.uuid('INVALID')).min(1).max(20),
    as: z.enum(['RESOLVED', 'DISMISSED']),
    reason: z
      .string()
      .trim()
      .max(FOLLOWUP_LIMITS.reason, 'TOO_LONG')
      .transform((s) => s || null)
      .nullable()
      .default(null),
  })
  .refine((b) => b.as === 'RESOLVED' || b.reason !== null, {
    message: 'REQUIRED',
    path: ['reason'],
  });

/** A WhatsApp link for an Egyptian or international number, or null when it has none. */
export function whatsappLink(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  // A local number (01xxxxxxxxx) gets Egypt's code.
  const full = digits.startsWith('0') && digits.length === 11 ? `2${digits}` : digits;
  return `https://wa.me/${full}`;
}
