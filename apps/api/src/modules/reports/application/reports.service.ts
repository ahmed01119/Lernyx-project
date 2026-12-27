import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type MarksReport,
  REPORT_LIMITS,
  type ReportBucket,
  type ReportLang,
  type ReportPoint,
  type ReportQuery,
  SALE_SOURCES,
  type SalesByTarget,
  type SalesReport,
  type StudentsReport,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { periodBounds } from '../../../database/period.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { CommerceFigures } from '../../commerce/application/commerce-figures.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { cairoTime, SHEET_WORDS, sheetFile } from './report-sheet.js';

const WEEK_MS = 7 * 86_400_000;

/** A ready Excel file and its name. */
export interface SheetDownload {
  name: string;
  file: Buffer;
}

/**
 * The teacher's reports (M4.5a, D95): students, marks and sales over a period, and their Excel
 * sheets. Built from the other modules' figures (section 7.1); runs in the workspace route's
 * scope. Permissions are checked by the controller; every sheet is kept in the team's activity.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly commerce: CommerceFigures,
    private readonly study: StudySignals,
    private readonly marks: MarkSignals,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
  ) {}

  courses(): Promise<{ id: string; title: string }[]> {
    return this.database.transaction((tx) => this.study.courseList(tx));
  }

  async students(q: ReportQuery): Promise<StudentsReport> {
    const bucket = bucketFor(q);
    return this.database.transaction(async (tx) => {
      const holders = await this.commerce.holdersByCourse(tx, q.courseId);
      const moves = await this.commerce.courseMoves(tx, q, q.courseId);
      const ids = [...new Set([...holders.map((h) => h.courseId), ...moves.keys()])];
      const watching = await this.study.courseWatching(tx, ids, new Date(Date.now() - WEEK_MS));
      const fresh = await this.commerce.newStudents(tx, q, bucket, q.courseId);
      const held = new Map(holders.map((h) => [h.courseId, h]));
      const courses = ids.map((id) => {
        const students = held.get(id)?.studentIds ?? [];
        const lessons = watching.lessons.get(id) ?? 0;
        const finished = watching.finished.get(id);
        const watched = watching.watched.get(id);
        const done = students.reduce((n, s) => n + Math.min(finished?.get(s) ?? 0, lessons), 0);
        return {
          course: { id, title: held.get(id)?.title ?? moves.get(id)?.title ?? '' },
          holders: students.length,
          added: moves.get(id)?.added ?? 0,
          watchedWeek: students.filter((s) => watched?.has(s)).length,
          progress:
            lessons && students.length
              ? Math.round((done / (lessons * students.length)) * 100)
              : null,
          ended: moves.get(id)?.ended ?? 0,
        };
      });
      courses.sort((a, b) => b.holders - a.holders || a.course.title.localeCompare(b.course.title));
      return {
        holders: fresh.holders,
        added: fresh.added,
        bucket,
        addedSeries: filled(q, bucket, fresh.series),
        courses,
      };
    });
  }

  async marksReport(q: ReportQuery): Promise<MarksReport> {
    const { start, end } = periodBounds(q);
    return this.database.transaction(async (tx) => {
      const items = await this.marks.report(tx, start, end, q.courseId);
      const needHolders = items.some((i) => i.closedSat);
      const holders = needHolders
        ? new Map((await this.commerce.holdersByCourse(tx)).map((h) => [h.courseId, h.studentIds]))
        : new Map<string, string[]>();
      return {
        items: items.map((i) => {
          const sat = new Set(i.closedSat ?? []);
          return {
            id: i.id,
            kind: i.kind,
            title: i.title,
            course: { id: i.courseId, title: i.courseTitle },
            sat: i.sat,
            average: i.average,
            passed: i.passed,
            missed: i.closedSat
              ? (holders.get(i.courseId) ?? []).filter((s) => !sat.has(s)).length
              : null,
            waiting: i.waiting,
          };
        }),
      };
    });
  }

  async sales(q: ReportQuery): Promise<SalesReport> {
    const bucket = bucketFor(q);
    return this.database.transaction(async (tx) => {
      const rows = await this.commerce.sales(tx, q, q.courseId);
      const series = await this.commerce.salesSeries(tx, q, bucket, q.courseId);
      const targets = new Map<string, SalesByTarget>();
      for (const r of rows) {
        const key = `${r.kind}:${r.targetId}`;
        const t = targets.get(key) ?? {
          target: { kind: r.kind, id: r.targetId, title: r.title },
          count: 0,
          piasters: 0,
        };
        t.count += r.count;
        t.piasters += r.piasters;
        targets.set(key, t);
      }
      return {
        sources: SALE_SOURCES.map((source) => ({
          source,
          count: rows.filter((r) => r.source === source).reduce((n, r) => n + r.count, 0),
          piasters: rows.filter((r) => r.source === source).reduce((n, r) => n + r.piasters, 0),
        })),
        bucket,
        series: filled(q, bucket, series),
        targets: [...targets.values()].sort((a, b) => b.piasters - a.piasters || b.count - a.count),
      };
    });
  }

  // ---- Excel sheets ----

  async studentsSheet(lang: ReportLang, courseId?: string): Promise<SheetDownload> {
    const w = SHEET_WORDS[lang];
    return this.database.transaction(async (tx) => {
      const list = await this.commerce.studentList(tx, REPORT_LIMITS.exportRows + 1, courseId);
      tooLarge(list.length);
      const ids = list.map((s) => s.studentId);
      const people = await this.accounts.findMany(tx, ids);
      const courseIds = [...new Set(list.flatMap((s) => s.courseIds))];
      const watching = await this.study.courseWatching(tx, courseIds, new Date());
      const last = await this.study.lastWatched(tx, ids);
      const averages = await this.marks.averages(tx, ids);
      const rows = list
        .map((s) => {
          const who = people.get(s.studentId);
          const lessons = s.courseIds.reduce((n, c) => n + (watching.lessons.get(c) ?? 0), 0);
          const done = s.courseIds.reduce(
            (n, c) =>
              n +
              Math.min(
                watching.finished.get(c)?.get(s.studentId) ?? 0,
                watching.lessons.get(c) ?? 0,
              ),
            0,
          );
          const watched = last.get(s.studentId);
          return [
            who?.fullName ?? '',
            who?.phone ?? '',
            who?.email ?? '',
            s.titles.join('، '),
            s.endsOn ?? w.lifetime,
            lessons ? done / lessons : null,
            watched ? cairoTime(watched) : '',
            averages.has(s.studentId) ? averages.get(s.studentId)! / 100 : null,
          ];
        })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'ar'));
      const file = await sheetFile(
        lang,
        w.students,
        [
          { header: w.name, width: 28 },
          { header: w.phone, width: 16 },
          { header: w.email, width: 28 },
          { header: w.holds, width: 40 },
          { header: w.lastDay, width: 18 },
          { header: w.progress, width: 12, numFmt: '0%' },
          { header: w.lastWatched, width: 18 },
          { header: w.average, width: 14, numFmt: '0%' },
        ],
        rows,
      );
      await this.record(tx, 'reports.export.students', { rows: rows.length, courseId });
      return { name: `students-${today()}.xlsx`, file };
    });
  }

  async marksSheet(lang: ReportLang, courseId: string): Promise<SheetDownload> {
    const w = SHEET_WORDS[lang];
    return this.database.transaction(async (tx) => {
      const holders = (await this.commerce.holdersByCourse(tx, courseId))[0]?.studentIds ?? [];
      tooLarge(holders.length);
      const { items, marks } = await this.marks.sheet(tx, courseId);
      const people = await this.accounts.findMany(tx, holders);
      const max = (itemId: string) =>
        [...marks.entries()].find(([k]) => k.startsWith(`${itemId}:`))?.[1].max;
      const rows = holders
        .map((s) => {
          const who = people.get(s);
          return [
            who?.fullName ?? '',
            who?.phone ?? who?.email ?? '',
            ...items.map((i) => marks.get(`${i.id}:${s}`)?.score ?? null),
          ];
        })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'ar'));
      const file = await sheetFile(
        lang,
        w.marks,
        [
          { header: w.name, width: 28 },
          { header: w.phone, width: 18 },
          ...items.map((i) => {
            const m = max(i.id);
            return { header: m ? `${i.title} (${w.outOf} ${m})` : i.title, width: 18 };
          }),
        ],
        rows,
      );
      await this.record(tx, 'reports.export.marks', { rows: rows.length, courseId });
      return { name: `marks-${today()}.xlsx`, file };
    });
  }

  async salesSheet(lang: ReportLang, q: ReportQuery): Promise<SheetDownload> {
    const w = SHEET_WORDS[lang];
    return this.database.transaction(async (tx) => {
      const list = await this.commerce.saleList(tx, q, REPORT_LIMITS.exportRows + 1, q.courseId);
      tooLarge(list.length);
      const people = await this.accounts.findMany(
        tx,
        list.map((s) => s.studentId),
      );
      const rows = list.map((s) => {
        const who = people.get(s.studentId);
        return [
          cairoTime(s.at),
          w[s.source],
          w[s.kind],
          s.title,
          who?.fullName ?? '',
          who?.phone ?? who?.email ?? '',
          s.piasters / 100,
        ];
      });
      const file = await sheetFile(
        lang,
        w.sales,
        [
          { header: w.date, width: 18 },
          { header: w.source, width: 14 },
          { header: w.kind, width: 10 },
          { header: w.item, width: 32 },
          { header: w.student, width: 28 },
          { header: w.phone, width: 18 },
          { header: w.amount, width: 14, numFmt: '#,##0.00' },
        ],
        rows,
      );
      await this.record(tx, 'reports.export.sales', {
        rows: rows.length,
        from: q.from,
        to: q.to,
        courseId: q.courseId,
      });
      return { name: `sales-${q.from}-${q.to}.xlsx`, file };
    });
  }

  private record(tx: Tx, action: string, after: Record<string, unknown>): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'report', after });
  }
}

/** Days are bars up to REPORT_LIMITS.dailyUpTo days; longer periods count by month. */
export function bucketFor(q: { from: string; to: string }): ReportBucket {
  const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 + 1;
  return days <= REPORT_LIMITS.dailyUpTo ? 'DAY' : 'MONTH';
}

/** Every day or month of the period, with zero where nothing happened. */
export function filled(
  q: { from: string; to: string },
  bucket: ReportBucket,
  points: ReportPoint[],
): ReportPoint[] {
  const got = new Map(points.map((p) => [p.at, p.value]));
  const out: ReportPoint[] = [];
  const end = new Date(`${q.to}T00:00:00Z`);
  const at = new Date(`${q.from}T00:00:00Z`);
  if (bucket === 'MONTH') at.setUTCDate(1);
  while (at <= end) {
    const key = at.toISOString().slice(0, bucket === 'DAY' ? 10 : 7);
    out.push({ at: key, value: got.get(key) ?? 0 });
    if (bucket === 'DAY') at.setUTCDate(at.getUTCDate() + 1);
    else at.setUTCMonth(at.getUTCMonth() + 1);
  }
  return out;
}

function tooLarge(rows: number): void {
  if (rows > REPORT_LIMITS.exportRows) {
    throw new AppError('REPORT_TOO_LARGE', HttpStatus.CONFLICT, {
      extensions: { limit: REPORT_LIMITS.exportRows },
    });
  }
}

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
}
