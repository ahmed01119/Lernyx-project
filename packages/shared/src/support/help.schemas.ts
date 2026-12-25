import { z } from 'zod';

// Help requests (M4.3, D91, D92): a student asks about a lesson, an exam or one of its questions,
// with one picture, and the teacher's team answers from one queue.

export const HELP_LIMITS = {
  /** Characters in one message. */
  body: 2000,
  /** One picture per message, not counted in the teacher's storage (D91). */
  pictureBytes: 5 * 1024 * 1024,
  /** Open requests a student may have with one teacher at a time. */
  openPerStudent: 3,
  /** An answered request the student does not reply to is closed after this many days. */
  autoCloseDays: 7,
  /** Pictures are deleted this many days after their request is closed; the words stay. */
  pictureKeepDays: 180,
} as const;

export const HELP_PAGE_SIZE = 20;

/** NEW: waits for the team. ANSWERED: waits for the student. CLOSED: final. */
export const HELP_STATUSES = ['NEW', 'ANSWERED', 'CLOSED'] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];

/** What the request is about, kept as it was when asked. */
export interface HelpAbout {
  kind: 'LESSON' | 'EXAM' | 'QUESTION';
  courseId: string;
  courseTitle: string;
  /** The lesson, or the exam or assignment item. */
  lessonId: string;
  title: string;
  /** The attempt the student asked from (EXAM, QUESTION). */
  attemptId: string | null;
  /** QUESTION only. */
  question: HelpQuestion | null;
}

export interface HelpQuestion {
  /** Its place in the attempt, from 1. */
  number: number;
  kind: 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'ESSAY';
  body: string;
  /**
   * The student's answer: the chosen options joined by « · », what they wrote, or `true` /
   * `false` for a true or false question (the web app puts it in words).
   */
  mine: string | null;
  /** The right answer, the same way; null for a written question. */
  right: string | null;
  earned: number | null;
  points: number;
}

export interface HelpMessage {
  id: string;
  fromTeam: boolean;
  /** The writer's name; for the team as the student sees it, the member's name. */
  author: string;
  body: string;
  hasPicture: boolean;
  at: string;
}

export interface HelpRequestSummary {
  id: string;
  status: HelpStatus;
  about: HelpAbout;
  /** The start of the first message. */
  preview: string;
  /** The teacher, for the student's list across teachers. */
  workspace: { slug: string; name: string };
  /** The student, for the team. */
  student: { id: string; name: string } | null;
  messages: number;
  lastAt: string;
  createdAt: string;
}

export interface HelpRequestDetail extends HelpRequestSummary {
  thread: HelpMessage[];
  closedAt: string | null;
  /** Closed by the timer, not by a person. */
  closedByTimer: boolean;
}

/**
 * What changed in a request since the reader's copy, asked every few seconds while it is open:
 * its status, and the messages after the first `after` ones.
 */
export interface HelpUpdates {
  status: HelpStatus;
  closedAt: string | null;
  closedByTimer: boolean;
  /** Messages in the request now. */
  messages: number;
  /** The new messages, oldest first; empty when nothing was added. */
  thread: HelpMessage[];
}

export interface HelpQueuePage {
  data: HelpRequestSummary[];
  total: number;
  page: number;
  pageSize: number;
  /** Requests waiting for the team, for the menu badge. */
  waiting: number;
}

const id = z.uuid('INVALID');
const body = z.string().trim().min(1, 'REQUIRED').max(HELP_LIMITS.body, 'TOO_LONG');

/**
 * A new request, sent as `multipart/form-data` with an optional `picture`: `kind`, then
 * `lessonId` (LESSON) or `attemptId` (EXAM) or `attemptId` and `questionId` (QUESTION), and `body`.
 */
export const askHelpSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('LESSON'), lessonId: id, body }),
  z.object({ kind: z.literal('EXAM'), attemptId: id, body }),
  z.object({ kind: z.literal('QUESTION'), attemptId: id, questionId: id, body }),
]);
export type AskHelp = z.infer<typeof askHelpSchema>;

/** A reply, from the student or the team, as `multipart/form-data` with an optional `picture`. */
export const helpReplySchema = z.object({ body });

/** `after`: how many messages the reader already has. */
export const helpUpdatesSchema = z.object({
  after: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const helpQueueSchema = z.object({
  status: z.enum(HELP_STATUSES).default('NEW'),
  courseId: id.optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
