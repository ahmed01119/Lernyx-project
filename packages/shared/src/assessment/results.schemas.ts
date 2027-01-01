// Results (M3.3b): per exam for the teacher, per student for the team, and "My results".
// The best attempt of each student counts (D87 decision 2).

/** Bands of the best marks, in tenths of the total: 0–9%, 10–19%, … 90–100%. */
export const RESULT_BANDS = 10;

export interface ExamResultStudent {
  student: { id: string; name: string };
  attempts: number;
  best: number;
  maxScore: number;
  pendingEssays: number;
  passed: boolean | null;
  lastSubmittedAt: string;
  /** Times the student left the exam's tab, over all attempts (no penalty). */
  awayCount: number;
  /** The attempt with the best mark, to open its review. */
  bestAttemptId: string;
  /** A questions assignment sent after its due time (M3.5b); false for exams. */
  late: boolean;
}

export interface ExamResultQuestion {
  id: string;
  body: string;
  kind: 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'ESSAY';
  points: number;
  /** Share of the marks earned over marked answers, 0–100; null before any. */
  percent: number | null;
  /** Answers counted (written answers waiting are not). */
  counted: number;
}

export interface ExamResults {
  examId: string;
  title: string;
  courseId: string;
  courseTitle: string;
  totalPoints: number;
  passPercent: number | null;
  /** Students with at least one submitted attempt. */
  sat: number;
  attempts: number;
  /** Of the best marks; null before anyone sat it. */
  average: number | null;
  highest: number | null;
  lowest: number | null;
  passedCount: number | null;
  pendingEssays: number;
  /** Students per band, RESULT_BANDS entries. */
  bands: number[];
  /** In the exam's order. */
  questions: ExamResultQuestion[];
  /** Best mark first. */
  students: ExamResultStudent[];
  /** Holders of the course who have not submitted an attempt. */
  notSat: { id: string; name: string }[];
}

/**
 * One exam or assignment (M3.5b) on a student's results, for the team or for the student. `examId`
 * is the outline item's id. For an answer sheet, `attempts` counts the sends and `pendingEssays`
 * is 1 while it waits to be marked.
 */
export interface StudentExamMark {
  examId: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  course: { id: string; title: string };
  /** Null: not marked yet, or hidden until `hiddenUntil`. */
  best: number | null;
  maxScore: number;
  attempts: number;
  pendingEssays: number;
  passed: boolean | null;
  lastSubmittedAt: string;
  /** The attempt to review; null for an answer sheet. */
  bestAttemptId: string | null;
  /** An assignment sent after its due time. */
  late: boolean;
  /** For the student: a questions assignment's mark shows after its due time (D90). */
  hiddenUntil: string | null;
}

export interface MyResult extends StudentExamMark {
  teacher: { slug: string; name: string };
}
