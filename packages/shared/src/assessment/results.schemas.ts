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

/** One exam on a student's results, for the team or for the student. */
export interface StudentExamMark {
  examId: string;
  title: string;
  course: { id: string; title: string };
  best: number;
  maxScore: number;
  attempts: number;
  pendingEssays: number;
  passed: boolean | null;
  lastSubmittedAt: string;
  bestAttemptId: string;
}

export interface MyResult extends StudentExamMark {
  teacher: { slug: string; name: string };
}
