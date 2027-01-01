import { z } from 'zod';

// Teacher reports (M4.5a, D95): students, marks and sales over a period, with Excel exports.

export const REPORT_LIMITS = {
  /** Days in one period. */
  maxDays: 366,
  /** Rows in one Excel file. */
  exportRows: 10_000,
  /** Periods longer than this are counted by month, not by day. */
  dailyUpTo: 62,
} as const;

const day = z.iso.date({ error: 'INVALID' });

export const REPORT_LANGS = ['ar', 'en'] as const;
export type ReportLang = (typeof REPORT_LANGS)[number];
const lang = z.enum(REPORT_LANGS).default('ar');

/** A period ends on or after it starts, and lasts at most REPORT_LIMITS.maxDays. */
function period<T extends z.ZodObject<{ from: typeof day; to: typeof day }>>(schema: T) {
  return schema
    .refine((q) => q.from <= q.to, { path: ['to'], message: 'BEFORE_FROM' })
    .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < REPORT_LIMITS.maxDays, {
      path: ['to'],
      message: 'TOO_LONG',
    });
}

const fields = { from: day, to: day, courseId: z.uuid('INVALID').optional() };

/** A period of days on Egypt's calendar, both ends included, and an optional course. */
export const reportQuerySchema = period(z.object(fields));
export type ReportQuery = z.output<typeof reportQuerySchema>;

/** A period of days with no course, for the platform reports (M4.5c). */
export const periodQuerySchema = period(z.object({ from: day, to: day }));

/** A platform sheet: a period and the sheet's language (M4.5c). */
export const periodSheetQuerySchema = period(z.object({ from: day, to: day, lang }));

/** The sales sheet: a period, an optional course, and the sheet's language. */
export const salesSheetQuerySchema = period(z.object({ ...fields, lang }));

/** The students sheet: who holds something now, or one course. */
export const studentsSheetQuerySchema = z.object({ courseId: z.uuid('INVALID').optional(), lang });

/** The marks sheet is one course's. */
export const marksSheetQuerySchema = z.object({ courseId: z.uuid('INVALID'), lang });

/** Bars of a chart: a day (YYYY-MM-DD) or a month (YYYY-MM). */
export type ReportBucket = 'DAY' | 'MONTH';
export interface ReportPoint {
  at: string;
  value: number;
}

export interface CourseStudents {
  course: { id: string; title: string };
  /** Holding it now. */
  holders: number;
  /** Given it in the period (distinct students). */
  added: number;
  /** Holders who watched a lesson in the last 7 days. */
  watchedWeek: number;
  /** Lessons finished out of those out now, across holders; null with no lesson out. */
  progress: number | null;
  /** Whose access ended in the period. */
  ended: number;
}

export interface StudentsReport {
  /** Distinct students holding something now, and those first given something in the period. */
  holders: number;
  added: number;
  bucket: ReportBucket;
  /** Students given something per day or month. */
  addedSeries: ReportPoint[];
  courses: CourseStudents[];
}

export interface MarkItemReport {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  course: { id: string; title: string };
  /** Students who sent it in the period. */
  sat: number;
  /** Average of each student's best mark, in percent. */
  average: number | null;
  /** Students who passed, when the exam has a pass mark. */
  passed: number | null;
  /** Exams that closed in the period: holders who never sat it. */
  missed: number | null;
  /** Answers or hand-ins waiting to be marked. */
  waiting: number;
}

export interface MarksReport {
  items: MarkItemReport[];
}

export const SALE_SOURCES = ['RECEIPT', 'CODE', 'MANUAL'] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

export interface SalesBySource {
  source: SaleSource;
  count: number;
  /** RECEIPT: money received. CODE and MANUAL: worth at the current price, when it has one. */
  piasters: number;
}

export interface SalesByTarget {
  target: { kind: 'COURSE' | 'BOOK' | 'BUNDLE'; id: string; title: string };
  count: number;
  piasters: number;
}

export interface SalesReport {
  sources: SalesBySource[];
  bucket: ReportBucket;
  /** Receipts' money and codes' worth together, per day or month. */
  series: ReportPoint[];
  targets: SalesByTarget[];
}
