import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ActivitySeries,
  PLATFORM_REPORT_LIMITS,
  type PlatformActivity,
  type PlatformGrowth,
  type PlatformTeacher,
  type PlatformTeachers,
  REPORT_LIMITS,
  type ReportLang,
  type SubscriptionState,
  type WorkspaceStatus,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import type { ActivityPart, Period, StudentActivity } from '../../../database/period.js';
import { RedisService } from '../../../redis/redis.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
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
 * The Super Admin's platform reports (M4.5c-1, D95): growth, activity and teachers over a period,
 * across every workspace, and the teachers sheet. Each report is kept
 * PLATFORM_REPORT_LIMITS.cacheSeconds in Redis per period (Redis being down only means no cache).
 * Numbers come from the other modules' exports (7.1); runs in the Super Admin's scope. A student
 * is active when they watched a lesson, sent an exam or an assignment, or asked for help.
 */
@Injectable()
export class PlatformReportsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly accounts: AccountDirectory,
    private readonly workspaces: WorkspacesRepository,
    private readonly subscriptions: SubscriptionsService,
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
