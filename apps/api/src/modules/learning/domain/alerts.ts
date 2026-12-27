import {
  ALERT_RULE_LIMITS,
  ALERT_RULES,
  type AlertDetails,
  type AlertRule,
  type AlertRuleSetting,
  type StudentAlertRule,
} from '@edu/shared';

const DAY = 86_400_000;

/** The teacher's rules with the defaults filled in, in ALERT_RULES order. */
export function withDefaults(
  saved: { rule: AlertRule; enabled: boolean; value: number | null }[],
): AlertRuleSetting[] {
  const byRule = new Map(saved.map((r) => [r.rule, r]));
  return ALERT_RULES.map((rule) => {
    const limit = ALERT_RULE_LIMITS[rule];
    const row = byRule.get(rule);
    return {
      rule,
      enabled: row?.enabled ?? true,
      value: limit ? (row?.value ?? limit.default) : null,
    };
  });
}

/** A rule's number when it is on, else undefined (MISSED_EXAM gives 0). */
export function ruleValue(rules: AlertRuleSetting[], rule: AlertRule): number | undefined {
  const r = rules.find((x) => x.rule === rule);
  return r?.enabled ? (r.value ?? 0) : undefined;
}

/** One reason found this morning to follow a student up. */
export interface AlertCase {
  studentUserId: string;
  rule: StudentAlertRule;
  key: string;
  courseId: string;
  courseTitle: string;
  targetId: string | null;
  details: AlertDetails;
}

export interface HeldState {
  studentUserId: string;
  courseId: string;
  courseTitle: string;
  since: Date;
  endsOn: string | null;
  lastAt: Date | null;
  remaining: number;
  behind: number;
}

export interface ItemSignal {
  studentUserId: string;
  courseId: string;
  itemId: string;
  title: string;
  percent?: number;
  exam?: boolean;
}

/** The day on Egypt's calendar (YYYY-MM-DD). */
export function cairoDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(at);
}

function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(toDay) - Date.parse(fromDay)) / DAY);
}

/** Every case the rules that are on find, from what the other modules reported. */
export function findCases(
  rules: AlertRuleSetting[],
  held: HeldState[],
  missed: ItemSignal[],
  low: ItemSignal[],
  now: Date,
): AlertCase[] {
  const cases: AlertCase[] = [];
  const titles = new Map(held.map((h) => [h.courseId, h.courseTitle]));
  const inactive = ruleValue(rules, 'INACTIVE');
  const behind = ruleValue(rules, 'BEHIND');
  const ending = ruleValue(rules, 'ACCESS_ENDING');
  const today = cairoDay(now);
  for (const h of held) {
    const base = {
      studentUserId: h.studentUserId,
      courseId: h.courseId,
      courseTitle: h.courseTitle,
    };
    if (inactive !== undefined && h.remaining > 0) {
      const days = Math.floor((now.getTime() - (h.lastAt ?? h.since).getTime()) / DAY);
      if (days >= inactive) {
        cases.push({
          ...base,
          rule: 'INACTIVE',
          key: `INACTIVE:${h.courseId}`,
          targetId: null,
          details: h.lastAt ? { days } : { days, never: true },
        });
      }
    }
    if (behind !== undefined && h.behind >= behind) {
      cases.push({
        ...base,
        rule: 'BEHIND',
        key: `BEHIND:${h.courseId}`,
        targetId: null,
        details: { count: h.behind },
      });
    }
    if (ending !== undefined && h.endsOn) {
      const days = daysBetween(today, h.endsOn);
      if (days >= 0 && days <= ending) {
        cases.push({
          ...base,
          rule: 'ACCESS_ENDING',
          key: `ACCESS_ENDING:${h.courseId}`,
          targetId: null,
          details: { endsOn: h.endsOn, days },
        });
      }
    }
  }
  const item = (rule: 'MISSED_EXAM' | 'LOW_SCORE', s: ItemSignal): AlertCase => ({
    studentUserId: s.studentUserId,
    rule,
    key: `${rule}:${s.itemId}`,
    courseId: s.courseId,
    courseTitle: titles.get(s.courseId) ?? '',
    targetId: s.itemId,
    details:
      rule === 'LOW_SCORE'
        ? { title: s.title, percent: s.percent, ...(s.exam ? { exam: true } : {}) }
        : { title: s.title },
  });
  if (ruleValue(rules, 'MISSED_EXAM') !== undefined) {
    for (const s of missed) cases.push(item('MISSED_EXAM', s));
  }
  if (ruleValue(rules, 'LOW_SCORE') !== undefined) {
    for (const s of low) cases.push(item('LOW_SCORE', s));
  }
  return cases;
}

/** An alert already kept: open, or closed by a member while its cause lasts. */
export interface KeptAlert {
  id: string;
  studentUserId: string;
  key: string;
  open: boolean;
}

export interface AlertPlan {
  /** New cases. */
  open: AlertCase[];
  /** Open alerts found again, with what was found this morning. */
  refresh: { id: string; found: AlertCase }[];
  /** Open alerts whose cause went: they close by themselves. */
  resolve: string[];
  /** Closed by a member, and the cause went: a new one may open when it comes back. */
  gone: string[];
}

/**
 * What to do with this morning's cases: one open alert per student and case; a case a member
 * closed stays closed while it lasts.
 */
export function planAlerts(cases: AlertCase[], kept: KeptAlert[]): AlertPlan {
  const plan: AlertPlan = { open: [], refresh: [], resolve: [], gone: [] };
  const keptBy = new Map<string, KeptAlert[]>();
  for (const k of kept) {
    const id = `${k.studentUserId}|${k.key}`;
    keptBy.set(id, [...(keptBy.get(id) ?? []), k]);
  }
  const found = new Set<string>();
  for (const c of cases) {
    const id = `${c.studentUserId}|${c.key}`;
    if (found.has(id)) continue;
    found.add(id);
    const same = keptBy.get(id) ?? [];
    const open = same.find((k) => k.open);
    if (open) plan.refresh.push({ id: open.id, found: c });
    else if (same.length === 0) plan.open.push(c);
  }
  for (const [id, same] of keptBy) {
    if (found.has(id)) continue;
    for (const k of same) (k.open ? plan.resolve : plan.gone).push(k.id);
  }
  return plan;
}
