import { Injectable } from '@nestjs/common';
import {
  cairoToday,
  DASHBOARD_LIMITS,
  type DashboardDeadline,
  type DashboardEngagement,
  type DashboardMoney,
  type DashboardStudents,
  type Permission,
  type WorkItem,
  type WorkspaceDashboard,
} from '@edu/shared';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import type { Period } from '../../../database/period.js';
import { RedisService } from '../../../redis/redis.service.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { CommerceFigures } from '../../commerce/application/commerce-figures.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { FollowupWork } from '../../learning/application/followup-work.js';
import { HelpWork } from '../../support/application/help-work.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { filled } from './reports.service.js';

const DAY_MS = 86_400_000;

/** Who may see the deadlines card: those who mark, follow students up or read results. */
const DEADLINE_RIGHTS: readonly Permission[] = [
  'assessment.grade',
  'assessment.result.view',
  'learning.alert.view',
];

/**
 * The team's console home (M4.5b-1, D95). The figures are counted when the page opens and kept
 * DASHBOARD_LIMITS.cacheSeconds in Redis per workspace (Redis being down only means no cache);
 * the member's work waiting is counted on every visit, so a finished task drops at once. Each
 * part needs its permission; the other modules' numbers come through their exports (7.1).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly commerce: CommerceFigures,
    private readonly study: StudySignals,
    private readonly marks: MarkSignals,
    private readonly help: HelpWork,
    private readonly followups: FollowupWork,
  ) {}

  async dashboard(): Promise<WorkspaceDashboard> {
    const member = actingMember();
    const can = (p: Permission) => member.permissions.includes(p);
    const today = cairoToday();
    const reports = can('reports.view');
    return {
      students: reports
        ? await this.cached(member.workspaceId, `students:${today}`, (tx) =>
            this.students(tx, today),
          )
        : null,
      engagement: reports
        ? await this.cached(member.workspaceId, 'engagement', (tx) => this.engagement(tx))
        : null,
      money: can('reports.financial.view')
        ? await this.cached(member.workspaceId, `money:${today}`, (tx) => this.money(tx, today))
        : null,
      deadlines: DEADLINE_RIGHTS.some(can)
        ? await this.cached(member.workspaceId, 'deadlines', (tx) => this.deadlines(tx))
        : null,
      work: await this.work(member.userId, can),
    };
  }

  private async students(tx: Tx, today: string): Promise<DashboardStudents> {
    const week = lastDays(today, DASHBOARD_LIMITS.days);
    const fresh = await this.commerce.newStudents(tx, week, 'DAY');
    return {
      holders: fresh.holders,
      added: fresh.added,
      series: filled(week, 'DAY', fresh.series),
    };
  }

  private async engagement(tx: Tx): Promise<DashboardEngagement> {
    const holders = await this.commerce.holdersByCourse(tx);
    const since = new Date(Date.now() - DASHBOARD_LIMITS.days * DAY_MS);
    const watching = await this.study.courseWatching(
      tx,
      holders.map((h) => h.courseId),
      since,
    );
    const everyone = new Set<string>();
    const watched = new Set<string>();
    for (const h of holders) {
      const seen = watching.watched.get(h.courseId);
      for (const s of h.studentIds) {
        everyone.add(s);
        if (seen?.has(s)) watched.add(s);
      }
    }
    return { holders: everyone.size, watched: watched.size };
  }

  private async money(tx: Tx, today: string): Promise<DashboardMoney> {
    const { month, before, days } = monthSoFar(today);
    const received = async (p: Period) => {
      const rows = (await this.commerce.sales(tx, p)).filter((r) => r.source === 'RECEIPT');
      return {
        piasters: rows.reduce((n, r) => n + r.piasters, 0),
        count: rows.reduce((n, r) => n + r.count, 0),
      };
    };
    return { month: await received(month), before: await received(before), days };
  }

  private async deadlines(tx: Tx): Promise<DashboardDeadline[]> {
    const items = await this.marks.deadlines(
      tx,
      DASHBOARD_LIMITS.deadlineDays,
      DASHBOARD_LIMITS.deadlines,
    );
    if (items.length === 0) return [];
    const held = new Map(
      (await this.commerce.holdersByCourse(tx)).map((h) => [h.courseId, new Set(h.studentIds)]),
    );
    return items.map((i) => {
      const holders = held.get(i.courseId) ?? new Set<string>();
      return {
        id: i.id,
        kind: i.kind,
        title: i.title,
        course: { id: i.courseId, title: i.courseTitle },
        at: i.at.toISOString(),
        holders: holders.size,
        sent: i.sentBy.filter((s) => holders.has(s)).length,
      };
    });
  }

  /** The member's work waiting, never cached; null when they may see none of it. */
  private async work(userId: string, can: (p: Permission) => boolean): Promise<WorkItem[] | null> {
    const help = can('support.ticket.view');
    const transfers = can('commerce.receipt.approve');
    const marking = can('assessment.grade');
    const followup = can('learning.alert.view');
    if (!help && !transfers && !marking && !followup) return null;
    return this.database.transaction(async (tx) => {
      const items: WorkItem[] = [];
      const add = (kind: WorkItem['kind'], c: { count: number; since: Date | null }) => {
        if (c.count > 0)
          items.push({ kind, count: c.count, since: c.since?.toISOString() ?? null });
      };
      if (help) {
        const h = await this.help.waiting(tx, userId);
        add('HELP_MINE', h.mine);
        add('HELP_WAITING', h.free);
      }
      if (transfers) add('TRANSFERS', await this.commerce.pendingTransfers(tx));
      if (marking) {
        const m = await this.marks.waitingWork(tx);
        add('ANSWERS', m.answers);
        add('HAND_INS', m.handIns);
      }
      if (followup) {
        const f = await this.followups.waiting(tx, userId);
        add('FOLLOWUP_MINE', f.mine);
        add('FOLLOWUP_NEW', f.free);
      }
      return items;
    });
  }

  /** A part from Redis, or counted now and kept for DASHBOARD_LIMITS.cacheSeconds. */
  private async cached<T>(workspaceId: string, part: string, count: (tx: Tx) => Promise<T>) {
    const key = `dash:${workspaceId}:${part}`;
    const hit = await this.redis.client.get(key).catch(() => null);
    if (hit) return JSON.parse(hit) as T;
    const value = await this.database.transaction(count);
    await this.redis.client
      .set(key, JSON.stringify(value), 'EX', DASHBOARD_LIMITS.cacheSeconds)
      .catch(() => undefined);
    return value;
  }
}

/** The last `days` Cairo days, today included. */
export function lastDays(today: string, days: number): Period {
  return { from: shift(today, -(days - 1)), to: today };
}

/**
 * This month up to today, and the same days of last month (cut at its last day), so the two
 * compare like for like.
 */
export function monthSoFar(today: string): { month: Period; before: Period; days: number } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 2, 1));
  const lastOfBefore = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m - 2, Math.min(d, lastOfBefore)));
  return {
    month: { from: `${today.slice(0, 8)}01`, to: today },
    before: { from: iso(first), to: iso(end) },
    days: d,
  };
}

function shift(day: string, by: number): string {
  return iso(new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS));
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}
