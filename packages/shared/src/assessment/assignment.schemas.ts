import { z } from 'zod';
import type { LessonOutline } from '../content/content.schemas.js';
import type { OrderStep } from '../learning/learning.schemas.js';

// Assignments (M3.5, D87 decisions 7 and 8, D88, D89). An assignment is an item of a course outline,
// like an exam: it shares the unit order, release rules and free preview. It is either an answer
// sheet the student uploads as pictures or PDF (M3.5a), or questions without time (M3.5b).

export const ASSIGNMENT_TYPES = ['UPLOAD', 'QUESTIONS'] as const;
export type AssignmentType = (typeof ASSIGNMENT_TYPES)[number];

export const ASSIGNMENT_LIMITS = {
  /** Files in one hand-in (D87 decision 7). */
  files: 5,
  /** Each file as sent, before pictures are made smaller. */
  fileBytes: 10 * 1024 * 1024,
  maxScore: 1000,
  instructions: 5000,
  note: 1000,
} as const;

/** What the student's file picker offers; the server reads each file to be sure. */
export const HAND_IN_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
export const HAND_IN_PAGE_SIZE = 20;

const when = z.iso.datetime({ offset: true, error: 'INVALID' });

/** Everything about an assignment. `version` is the one the client last read. */
export const assignmentSettingsSchema = z.object({
  version: z.number().int().min(1),
  /** Changed only while nothing is handed in (M3.5b). */
  type: z.enum(ASSIGNMENT_TYPES, 'INVALID'),
  title: z.string().trim().min(2, 'TOO_SHORT').max(120, 'TOO_LONG'),
  instructions: z.string().trim().max(ASSIGNMENT_LIMITS.instructions, 'TOO_LONG'),
  maxScore: z.number().int().min(1, 'INVALID').max(ASSIGNMENT_LIMITS.maxScore, 'INVALID'),
  /** Null: no due time, so nothing is late. */
  dueAt: when.nullable(),
  /** After the due time: hand-ins are taken and marked late, or refused (D87 decision 8). */
  acceptLate: z.boolean(),
});

/** Marks for one hand-in, from 0 to the assignment's marks; marking again replaces them. */
export const markHandInSchema = z.object({
  score: z.number().int('INVALID').min(0, 'INVALID'),
  note: z.string().trim().max(ASSIGNMENT_LIMITS.note, 'TOO_LONG').default(''),
  version: z.number().int().min(1),
});

export const handInQuerySchema = z.object({
  assignmentId: z.uuid('INVALID').optional(),
  state: z.enum(['pending', 'marked'], 'INVALID').default('pending'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

// ---- Responses ----

/** What the course outline shows of an assignment. */
export interface AssignmentOutlineInfo {
  type: AssignmentType;
  dueAt: string | null;
  /** For questions, the points of its questions. */
  maxScore: number;
  /** Questions of a questions assignment; 0 for an answer sheet. */
  questionCount: number;
  /** Hand-ins waiting to be marked (for questions: with written answers waiting). */
  waiting: number;
}

/** The teacher's whole assignment. Its id is the outline item's id. */
export interface AssignmentDetail {
  id: string;
  courseId: string;
  courseTitle: string;
  unitTitle: string;
  /** The outline item: title, release rules and free preview (edited like a lesson's). */
  item: LessonOutline;
  type: AssignmentType;
  instructions: string;
  maxScore: number;
  dueAt: string | null;
  acceptLate: boolean;
  version: number;
  /** Something is handed in: the type stays as it is. */
  typeLocked: boolean;
  /** For questions: students who sent their answers. */
  handIns: { total: number; waiting: number; marked: number; late: number };
}

export interface HandInFile {
  id: string;
  fileName: string;
  /** `image/jpeg` for pictures (kept as JPEG) or `application/pdf`. */
  contentType: string;
  sizeBytes: number;
}

/** One student's hand-in, for the teacher. */
export interface HandInItem {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  courseTitle: string;
  maxScore: number;
  dueAt: string | null;
  student: { id: string; name: string };
  /** The last time it was sent. */
  submittedAt: string;
  late: boolean;
  /** How many times it was sent. */
  sends: number;
  files: HandInFile[];
  /** Null while waiting. */
  score: number | null;
  note: string | null;
  markedAt: string | null;
  markedBy: string | null;
  version: number;
}

/** An assignment with hand-ins to mark, for the queue's filter. */
export interface HandInAssignment {
  id: string;
  title: string;
  courseTitle: string;
  pending: number;
}

export interface HandInPage {
  assignments: HandInAssignment[];
  items: HandInItem[];
  /** Hand-ins in this state (and assignment, when filtered). */
  total: number;
  page: number;
  pageSize: number;
}

/** The student's own hand-in. */
export interface StudentHandIn {
  submittedAt: string;
  late: boolean;
  sends: number;
  files: HandInFile[];
  score: number | null;
  note: string | null;
  markedAt: string | null;
}

/** An assignment's page for the student. */
export interface StudentAssignment {
  id: string;
  title: string;
  instructions: string;
  unitTitle: string;
  course: { id: string; title: string };
  teacher: { slug: string; name: string };
  type: AssignmentType;
  maxScore: number;
  dueAt: string | null;
  acceptLate: boolean;
  /** Needs the course first (not a free assignment). */
  locked: boolean;
  /** In a course with a fixed order: the lesson or exam to finish first, else null. */
  waitsFor: OrderStep | null;
  /** The teacher's team sees the page and cannot hand in. */
  preview: boolean;
  /** Sending now is allowed: not marked yet, and not past a closed due time. */
  canHandIn: boolean;
  /** Sending now would be late. */
  lateNow: boolean;
  handIn: StudentHandIn | null;
  /** A questions assignment (M3.5b); null for an answer sheet. */
  questions: StudentQuestionsWork | null;
}

/**
 * The student's work on a questions assignment (M3.5b, D89, D90). With a due time, answers may be
 * changed and sent again until it, unless the teacher has marked a written answer; the mark and
 * the right answers show after it. Without one, the send is final and both show at once.
 */
export interface StudentQuestionsWork {
  questionCount: number;
  totalPoints: number;
  /** An attempt going on, to resume. */
  openAttemptId: string | null;
  /** May start, resume or change the answers now. */
  canAnswer: boolean;
  /** The sent answers, if any. */
  sent: {
    attemptId: string;
    submittedAt: string;
    late: boolean;
    /** Answers may still be changed and sent again. */
    canChange: boolean;
    /** Shown once the mark is out: after the due time, or at once without one. */
    revealed: boolean;
    score: number | null;
    maxScore: number | null;
    pendingEssays: number;
  } | null;
}
