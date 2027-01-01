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

/** The team's tabs: a status, or MINE for the open requests the member holds (M4.3b). */
export const HELP_QUEUE_TABS = ['MINE', ...HELP_STATUSES] as const;
export type HelpQueueTab = (typeof HELP_QUEUE_TABS)[number];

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
  /** Written by Lernova in a complaint (M6.4b); only Lernova sees who wrote it. */
  fromPlatform?: boolean;
  /** The writer's name; for the team as the student sees it, the member's name. */
  author: string;
  body: string;
  hasPicture: boolean;
  /** A note for the team only (M4.3b); the student never receives it. */
  internal: boolean;
  at: string;
}

/**
 * A line of the request's history (M4.3b). CLAIMED: a member took it. ASSIGNED / UNASSIGNED: a
 * supervisor gave it to `target` or took it back. ESCALATED: handed over to the teacher. CLOSED.
 * The student sees only ESCALATED, with no names.
 */
export const HELP_EVENT_KINDS = [
  'CLAIMED',
  'ASSIGNED',
  'UNASSIGNED',
  'ESCALATED',
  'CLOSED',
] as const;
export type HelpEventKind = (typeof HELP_EVENT_KINDS)[number];

export interface HelpEvent {
  id: string;
  kind: HelpEventKind;
  /** Who did it; null for the timer, and for the student. */
  actor: string | null;
  /** Who it was given to (ASSIGNED, ESCALATED); null for the student. */
  target: string | null;
  at: string;
}

/** A member who can answer requests, for assigning (M4.3b). */
export interface HelpTeamMember {
  id: string;
  name: string;
  isOwner: boolean;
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
  /** The member holding it, for the team (M4.3b). */
  assignee: { id: string; name: string } | null;
  /** Handed over to the teacher (M4.3b); the student sees it too. */
  escalated: boolean;
  messages: number;
  lastAt: string;
  createdAt: string;
}

export interface HelpRequestDetail extends HelpRequestSummary {
  thread: HelpMessage[];
  /** The history lines, oldest first (M4.3b). */
  events: HelpEvent[];
  /** The student's other requests with this teacher, for the team (M4.3b-2); 0 for the student. */
  others: number;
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
  /** The history lines after the first `events` ones. */
  events: HelpEvent[];
  assignee: { id: string; name: string } | null;
  escalated: boolean;
}

export interface HelpQueuePage {
  data: HelpRequestSummary[];
  total: number;
  page: number;
  pageSize: number;
  /** Requests waiting for the team, for the menu badge. */
  waiting: number;
  /** Open requests the member holds, for the MINE tab. */
  mine: number;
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
export const helpReplySchema = z.object({
  body,
  /** From the team: it began as a draft written with AI (M10.3b). */
  fromDraft: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

/** `after`: how many messages the reader already has; `events`: how many history lines. */
export const helpUpdatesSchema = z.object({
  after: z.coerce.number().int().min(0).max(100_000).default(0),
  events: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Gives a request to a member, or takes it back with `null` (`support.ticket.assign`). */
export const helpAssignSchema = z.object({ userId: id.nullable() });

/** Hands a request over to the teacher, with an optional note for them. */
export const helpEscalateSchema = z.object({
  note: z.string().trim().max(HELP_LIMITS.body, 'TOO_LONG').optional(),
});

/** A note for the team only. */
export const helpNoteSchema = z.object({ body });

export const helpQueueSchema = z.object({
  status: z.enum(HELP_QUEUE_TABS).default('NEW'),
  courseId: id.optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

// Saved replies (M4.3b-2, D93): the team's ready answers. Everyone who answers uses them; the
// teacher and holders of `support.ticket.assign` add, change and delete them.

export const SAVED_REPLY_LIMITS = {
  title: 80,
  body: HELP_LIMITS.body,
  /** Saved replies one teacher keeps. */
  perWorkspace: 100,
} as const;

/** Written in a saved reply, replaced with the student's first name when it is used. */
export const SAVED_REPLY_NAME_TOKENS = ['{الاسم}', '{name}'] as const;

export interface SavedReply {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

export const savedReplySchema = z.object({
  title: z.string().trim().min(1, 'REQUIRED').max(SAVED_REPLY_LIMITS.title, 'TOO_LONG'),
  body: z.string().trim().min(1, 'REQUIRED').max(SAVED_REPLY_LIMITS.body, 'TOO_LONG'),
});
export type SavedReplyInput = z.infer<typeof savedReplySchema>;

/** Puts the student's first name where the reply asks for it. */
export function fillSavedReply(body: string, studentName: string): string {
  const first = studentName.trim().split(/\s+/)[0] ?? '';
  return SAVED_REPLY_NAME_TOKENS.reduce((text, token) => text.replaceAll(token, first), body);
}
