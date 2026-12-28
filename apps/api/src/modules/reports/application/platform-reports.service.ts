import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ActivitySeries,
  PLATFORM_REPORT_LIMITS,
  type PlatformActivity,
  type PlatformGrowth,
  type PlatformPaymentMethod,
  type PlatformRenewals,
  type PlatformRevenue,
  type PlatformTeacher,
  type PlatformTeachers,
  REPORT_LIMITS,
  type ReportLang,
  SALE_SOURCES,
  type SubscriptionState,
  type WorkspaceStatus,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import type { ActivityPart, Period, StudentActivity } from '../../../database/period.js';
import { RedisService } from '../../../redis/redis.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { BillingFigures } from '../../billing/application/billing-figures.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { CommerceFigures } from '../../commerce/application/commerce-figures.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { ReviewLookup } from '../../reviews/application/review-lookup.js';
import { HelpWork } from '../../support/application/help-work.js';
import { WorkspacesRepository } from '../../workspaces/infrastructure/workspaces.repository.js';
import { cairoTime, SHEET_WORDS, sheetFile } from './report-sheet.js';
import { bucketFor, filled, type SheetDownload } from './reports.service.js';

const GB = 1024 ** 3;

/**
 * The Super Admin's platform reports (M4.5c, D95): growth, activity, teachers and revenue over a
 * period, across every workspace, renewals due, and the teachers and payments sheets. Each report is kept
 * PLATFORM_REPORT_LIMITS.cacheSeconds in Redis per period (Redis being down only means no cache).
 * Numbers come from the other modules' exports (7.1); runs in the Super Admin's scope. A student
 * is active when they watched a lesson, sent an exam or an assignment, or asked for help.
 * Renewals are counted every time, so a recorded payment takes a workspace off at once.
 */
@Injectable()
export class PlatformReportsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly accounts: AccountDirectory,
    private readonly workspaces: WorkspacesRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly billing: BillingFigures,
    private readonly commerce: CommerceFigures,
    private readonly study: StudySignals,
    private readonly marks: MarkSignals,
    private readonly help: HelpWork,
    private readonly reviews: ReviewLookup,
    private readonly audit: AuditLogWriter,
  ) {}

  growth(p: Period): Promise<PlatformGrowth> {
    return this.cached('growth', p, async (tx) => {
      const bucket = bucketFor(p);
      const signups = await this.accounts.studentSignups(tx, p, bucket);
      const active = new Set((await this.activePairs(tx, p)).map((a) => a.studentId));
      const workspaces: Record<WorkspaceStatus, number> = {
        PENDING_APPROVAL: 0,
        ACTIVE: 0,
        REJECTED: 0,
        SUSPENDED: 0,
      };
      for (const row of await this.workspaces.countWorkspacesByStatus(tx)) {
        workspaces[row.status] = row.value;
      }
      return {
        students: signups.total,
        added: signups.series.reduce((n, x) => n + x.value, 0),
        active: active.size,
        bucket,
        addedSeries: filled(p, bucket, signups.series),
        teachers: await this.workspaces.applications(tx, p),
        workspaces,
      };
    });
  }

  activity(p: Period): Promise<PlatformActivity> {
    return this.cached('activity', p, async (tx) => {
      const bucket = bucketFor(p);
      const parts: [ActivitySeries['metric'], ActivityPart][] = [
        ['WATCHERS', await this.study.platformWatching(tx, p, bucket)],
        ['EXAMS', await this.marks.platformExams(tx, p, bucket)],
        ['HAND_INS', await this.marks.platformHandIns(tx, p, bucket)],
        ['HELP', await this.help.platformOpened(tx, p, bucket)],
        ['REVIEWS', await this.reviews.platformWritten(tx, p, bucket)],
      ];
      return {
        bucket,
        metrics: parts.map(([metric, part]) => ({
          metric,
          total: part.total,
          series: filled(p, bucket, part.series),
        })),
      };
    });
  }

  teachers(p: Period): Promise<PlatformTeachers> {
    return this.cached('teachers', p, async (tx) => ({ teachers: await this.teacherRows(tx, p) }));
  }

  async teachersSheet(lang: ReportLang, p: Period): Promise<SheetDownload> {
    const w = SHEET_WORDS[lang];
    const { teachers } = await this.teachers(p);
    if (teachers.length > REPORT_LIMITS.exportRows) {
      throw new AppError('REPORT_TOO_LARGE', HttpStatus.CONFLICT, {
        extensions: { limit: REPORT_LIMITS.exportRows },
      });
    }
    const status: Record<WorkspaceStatus, string> = {
      PENDING_APPROVAL: w.PENDING_APPROVAL,
      ACTIVE: w.APPROVED,
      REJECTED: w.REJECTED,
      SUSPENDED: w.SUSPENDED,
    };
    const state: Record<SubscriptionState, string> = {
      TRIAL: w.TRIAL,
      ACTIVE: w.PAID,
      GRACE: w.GRACE,
      EXPIRED: w.EXPIRED,
      NONE: w.NONE,
    };
    const gb = (bytes: number) => Math.round((bytes / GB) * 100) / 100;
    const rows = teachers.map((t) => [
      t.name,
      t.owner,
      t.slug,
      status[t.status],
      t.students,
      t.added,
      t.active,
      gb(t.storageBytes),
      t.storageLimitBytes === null ? null : gb(t.storageLimitBytes),
      t.plan ? t.plan.name[lang] : '',
      state[t.plan?.state ?? 'NONE'],
      t.plan ? cairoTime(new Date(t.plan.endsAt)).slice(0, 10) : '',
      t.lastActiveAt ? cairoTime(new Date(t.lastActiveAt)) : '',
    ]);
    const file = await sheetFile(
      lang,
      w.teachers,
      [
        { header: w.teacher, width: 28 },
        { header: w.owner, width: 24 },
        { header: w.address, width: 20 },
        { header: w.status, width: 16 },
        { header: w.studentsNow, width: 12 },
        { header: w.added, width: 12 },
        { header: w.active, width: 14 },
        { header: w.storageUsed, width: 16, numFmt: '0.00' },
        { header: w.storageLimit, width: 16 },
        { header: w.plan, width: 18 },
        { header: w.planState, width: 14 },
        { header: w.planEnds, width: 14 },
        { header: w.lastActive, width: 18 },
      ],
      rows,
    );
    await this.database.transaction((tx) =>
      this.audit.record(tx, {
        action: 'admin.reports.export.teachers',
        entityType: 'report',
        after: { rows: rows.length, from: p.from, to: p.to },
      }),
    );
    return { name: `teachers-${p.from}-${p.to}.xlsx`, file };
  }

  revenue(p: Period): Promise<PlatformRevenue> {
    return this.cached('revenue', p, async (tx) => {
      const bucket = bucketFor(p);
      const payments = await this.billing.payments(tx, p, bucket, Number.MAX_SAFE_INTEGER);
      const sum = (list: { piasters: number }[]) => list.reduce((n, x) => n + x.piasters, 0);
      const byAt = new Map<string, number>();
      const methods = new Map<PlatformPaymentMethod, { count: number; piasters: number }>();
      const plans = new Map<string, PlatformRevenue['plans'][number]>();
      const planOf = (id: string, name: { ar: string; en: string }) => {
        const found = plans.get(id) ?? { id, name, workspaces: 0, count: 0, piasters: 0 };
        plans.set(id, found);
        return found;
      };
      for (const y of payments) {
        byAt.set(y.at, (byAt.get(y.at) ?? 0) + y.piasters);
        const m = methods.get(y.method) ?? { count: 0, piasters: 0 };
        methods.set(y.method, { count: m.count + 1, piasters: m.piasters + y.piasters });
        const plan = planOf(y.plan.id, { ar: y.plan.ar, en: y.plan.en });
        plan.count += 1;
        plan.piasters += y.piasters;
      }
      const states: PlatformRevenue['states'] = {
        TRIAL: 0,
        ACTIVE: 0,
        GRACE: 0,
        EXPIRED: 0,
        NONE: 0,
      };
      const inForce = await this.subscriptions.plansOf(tx);
      for (const t of await this.workspaces.teacherDirectory(tx, Number.MAX_SAFE_INTEGER)) {
        if (t.status !== 'ACTIVE') continue;
        const plan = inForce.get(t.id);
        states[plan?.state ?? 'NONE'] += 1;
        // The trial is counted in the states; the plans list is about paid plans.
        if (plan && !plan.trialPlan && (plan.state === 'ACTIVE' || plan.state === 'GRACE')) {
          planOf(plan.planId, plan.name).workspaces += 1;
        }
      }
      const sales = await this.commerce.sales(tx, p);
      return {
        bucket,
        payments: {
          count: payments.length,
          piasters: sum(payments),
          series: filled(
            p,
            bucket,
            [...byAt].map(([at, value]) => ({ at, value })),
          ),
        },
        newPaid: payments.filter((y) => !y.renewal).length,
        renewals: payments.filter((y) => y.renewal).length,
        states,
        plans: [...plans.values()].sort(
          (a, b) => b.piasters - a.piasters || b.workspaces - a.workspaces,
        ),
        methods: [...methods]
          .map(([method, m]) => ({ method, ...m }))
          .sort((a, b) => b.piasters - a.piasters),
        sales: {
          sources: SALE_SOURCES.map((source) => {
            const rows = sales.filter((r) => r.source === source);
            return { source, count: rows.reduce((n, r) => n + r.count, 0), piasters: sum(rows) };
          }),
          pending: (await this.commerce.pendingTransfers(tx)).count,
          series: filled(p, bucket, await this.commerce.receiptSeries(tx, p, bucket)),
        },
      };
    });
  }

  /** Never cached: recording a payment must take a workspace off the list at once. */
  renewals(): Promise<PlatformRenewals> {
    return this.database.transaction(async (tx) => {
      const due = await this.subscriptions.renewalsDue(tx, PLATFORM_REPORT_LIMITS.renewalDays);
      const teachers = new Map(
        (await this.workspaces.teacherDirectory(tx, Number.MAX_SAFE_INTEGER)).map((t) => [t.id, t]),
      );
      return {
        renewals: due.flatMap((d) => {
          const t = teachers.get(d.workspaceId);
          if (!t || t.status !== 'ACTIVE') return [];
          return [
            {
              id: t.id,
              name: t.name,
              slug: t.slug,
              owner: t.owner,
              state: d.state,
              plan: d.plan,
              endsAt: d.endsAt.toISOString(),
              graceEndsAt: d.graceEndsAt.toISOString(),
            },
          ];
        }),
      };
    });
  }

  /** Every payment in the period, newest first; notes stay out (they may be internal). */
  async paymentsSheet(lang: ReportLang, p: Period): Promise<SheetDownload> {
    const w = SHEET_WORDS[lang];
    const { payments, teachers, recorders } = await this.database.transaction(async (tx) => {
      const payments = await this.billing.payments(
        tx,
        p,
        bucketFor(p),
        REPORT_LIMITS.exportRows + 1,
      );
      if (payments.length > REPORT_LIMITS.exportRows) {
        throw new AppError('REPORT_TOO_LARGE', HttpStatus.CONFLICT, {
          extensions: { limit: REPORT_LIMITS.exportRows },
        });
      }
      const teachers = new Map(
        (await this.workspaces.teacherDirectory(tx, Number.MAX_SAFE_INTEGER)).map((t) => [t.id, t]),
      );
      const recorders = await this.accounts.findMany(
        tx,
        payments.map((y) => y.recordedBy),
      );
      return { payments, teachers, recorders };
    });
    const rows = payments.map((y) => [
      cairoTime(y.paidAt),
      teachers.get(y.workspaceId)?.name ?? '',
      teachers.get(y.workspaceId)?.owner ?? '',
      y.plan[lang],
      y.periodMonths,
      y.renewal ? w.RENEWAL : w.NEW_PAID,
      y.piasters / 100,
      w[y.method],
      y.reference ?? '',
      recorders.get(y.recordedBy)?.fullName ?? '',
    ]);
    const file = await sheetFile(
      lang,
      w.payments,
      [
        { header: w.date, width: 18 },
        { header: w.teacher, width: 28 },
        { header: w.owner, width: 24 },
        { header: w.plan, width: 18 },
        { header: w.months, width: 12 },
        { header: w.paymentKind, width: 16 },
        { header: w.amount, width: 14, numFmt: '#,##0.00' },
        { header: w.method, width: 16 },
        { header: w.reference, width: 20 },
        { header: w.recordedBy, width: 24 },
      ],
      rows,
    );
    await this.database.transaction((tx) =>
      this.audit.record(tx, {
        action: 'admin.reports.export.payments',
        entityType: 'report',
        after: { rows: rows.length, from: p.from, to: p.to },
      }),
    );
    return { name: `payments-${p.from}-${p.to}.xlsx`, file };
  }

  private async teacherRows(tx: Tx, p: Period): Promise<PlatformTeacher[]> {
    const list = await this.workspaces.teacherDirectory(tx, REPORT_LIMITS.exportRows + 1);
    const holders = await this.commerce.holdersByWorkspace(tx, p);
    const storage = await this.study.storageByWorkspace(tx);
    const plans = await this.subscriptions.plansOf(tx);
    const active = new Map<string, { students: Set<string>; lastAt: Date }>();
    for (const a of await this.activePairs(tx, p)) {
      const seen = active.get(a.workspaceId) ?? { students: new Set<string>(), lastAt: a.lastAt };
      seen.students.add(a.studentId);
      if (a.lastAt > seen.lastAt) seen.lastAt = a.lastAt;
      active.set(a.workspaceId, seen);
    }
    return list
      .map((t) => {
        const plan = plans.get(t.id);
        const seen = active.get(t.id);
        return {
          id: t.id,
          name: t.name,
          slug: t.slug,
          status: t.status,
          owner: t.owner,
          students: holders.get(t.id)?.holders ?? 0,
          added: holders.get(t.id)?.added ?? 0,
          active: seen?.students.size ?? 0,
          storageBytes: storage.get(t.id) ?? 0,
          storageLimitBytes: plan && plan.storageGb > 0 ? plan.storageGb * GB : null,
          plan: plan ? { name: plan.name, state: plan.state, endsAt: plan.endsAt } : null,
          lastActiveAt: seen?.lastAt.toISOString() ?? null,
        };
      })
      .sort((a, b) => b.students - a.students || a.name.localeCompare(b.name, 'ar'));
  }

  /** Who did something where in the period: watched, sent an exam or an assignment, asked. */
  private async activePairs(tx: Tx, p: Period): Promise<StudentActivity[]> {
    const bucket = bucketFor(p);
    return [
      ...(await this.study.platformWatching(tx, p, bucket)).pairs,
      ...(await this.marks.platformExams(tx, p, bucket)).pairs,
      ...(await this.marks.platformHandIns(tx, p, bucket)).pairs,
      ...(await this.help.platformOpened(tx, p, bucket)).pairs,
    ];
  }

  /** A report from Redis, or counted now and kept for PLATFORM_REPORT_LIMITS.cacheSeconds. */
  private async cached<T>(part: string, p: Period, count: (tx: Tx) => Promise<T>): Promise<T> {
    const key = `admrep:${part}:${p.from}:${p.to}`;
    const hit = await this.redis.client.get(key).catch(() => null);
    if (hit) return JSON.parse(hit) as T;
    const value = await this.database.transaction(count);
    await this.redis.client
      .set(key, JSON.stringify(value), 'EX', PLATFORM_REPORT_LIMITS.cacheSeconds)
      .catch(() => undefined);
    return value;
  }
}
