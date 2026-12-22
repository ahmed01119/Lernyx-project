import { z } from 'zod';

// Marking written answers (M3.3a): the teacher's queue, one answer at a time.

export const GRADING_NOTE_MAX = 1000;
export const GRADING_PAGE_SIZE = 20;

export const gradingQuerySchema = z.object({
  examId: z.uuid('INVALID').optional(),
  state: z.enum(['pending', 'marked'], 'INVALID').default('pending'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

/** Marks for one written answer; giving them again replaces them. */
export const gradeAnswerSchema = z.object({
  earned: z.number().int('INVALID').min(0, 'INVALID'),
  note: z.string().trim().max(GRADING_NOTE_MAX, 'TOO_LONG').default(''),
});

/** An exam with written answers to mark, for the queue's filter. */
export interface GradingExam {
  id: string;
  title: string;
  courseTitle: string;
  pending: number;
}

export interface GradingItem {
  answerId: string;
  attemptId: string;
  examId: string;
  examTitle: string;
  courseTitle: string;
  student: { id: string; name: string };
  attemptNumber: number;
  submittedAt: string;
  question: {
    id: string;
    body: string;
    imageUrl: string | null;
    points: number;
    /** The teacher's model answer or explanation, to mark against. */
    explanation: string | null;
  };
  text: string;
  /** Null while waiting. */
  earned: number | null;
  note: string | null;
  gradedAt: string | null;
  gradedBy: string | null;
}

export interface GradingPage {
  exams: GradingExam[];
  items: GradingItem[];
  /** Answers in this state (and exam, when filtered). */
  total: number;
  page: number;
  pageSize: number;
}
