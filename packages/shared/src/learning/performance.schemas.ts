import { z } from 'zod';
import type { GroupAttendanceFacts } from '../centers/attendance.schemas.js';
import { type Locale, SUPPORTED_LOCALES } from '../i18n/locale-codes.js';

// A student's performance in one course (M10.2, D120), for the team only: facts the platform works
// out, and, once the owner turns it on, a summary AI writes from those facts when asked.

export const PERFORMANCE_LIMITS = {
  /** Marks needed before the direction shows and a summary can be asked for. */
  marks: 3,
  /** The latest marks shown and sent. */
  latest: 20,
  /** Questions with points lost, the most points first. */
  lost: 10,
  /** Students who must have a mark before the class average shows. */
  classOf: 5,
  /** Points of a hundred between the earlier and the latest marks that count as a change. */
  change: 10,
  /** Summaries for one teacher or center in a month. */
  summariesPerMonth: 50,
  /** Days a summary is kept. */
  keptDays: 90,
} as const;

export interface PerformanceMark {
  itemId: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  score: number;
  max: number;
  percent: number;
  at: string;
  /** Average of the class in percent; null while few have a mark. */
  classAverage: number | null;
}

export interface LostPoints {
  itemTitle: string;
  question: string;
  /** From the question bank; null when the question has none. */
  topic: string | null;
  lost: number;
  points: number;
}

export interface PerformanceFacts {
  /** The best mark of each exam and assignment marked in full, oldest first. */
  marks: PerformanceMark[];
  average: number | null;
  /** The latest marks against the ones before them; null with too few marks. */
  trend: { direction: 'UP' | 'DOWN' | 'STEADY'; earlier: number; latest: number } | null;
  lost: LostPoints[];
  topics: { topic: string; lost: number; points: number }[];
  /** Exams that closed in the last 30 days without the student. */
  missed: string[];
  lessons: { out: number; finished: number };
  lastWatchedAt: string | null;
  /** Live classes of the course that ended since the student joined it. */
  live: { held: number; attended: number };
  /** Sessions of the course's center groups (M5.6c); null with no group tied to the course. */
  groups: GroupAttendanceFacts | null;
}

export interface StudentSummary {
  /** What goes well, and where the difficulty is. */
  well: string[];
  hard: string[];
  changed: string | null;
  /** What the team could do, three at most. */
  actions: string[];
  writtenAt: string;
  by: string;
  /** Something changed since it was written. */
  outdated: boolean;
}

export interface StudentPerformance {
  facts: PerformanceFacts;
  summary: StudentSummary | null;
  ai: {
    /** False when Lernova has no AI set up. */
    available: boolean;
    enabled: boolean;
    /** Summaries left this month. */
    left: number;
  };
}

export const writeSummarySchema = z.object({
  /** The language to write in: the one the reader uses. */
  locale: z.enum(SUPPORTED_LOCALES),
});
export type WriteSummary = { locale: Locale };

export const summariesSwitchSchema = z.object({ enabled: z.boolean() });
