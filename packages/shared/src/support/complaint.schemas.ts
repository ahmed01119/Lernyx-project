import { z } from 'zod';
import { HELP_LIMITS, type HelpMessage, type HelpStatus, HELP_STATUSES } from './help.schemas.js';

// Complaints (M6.4, D103): a student, or a parent about their child, complains to a teacher or a
// center. Kept in one table with help requests (C1), but read by far fewer people.

export const COMPLAINT_LIMITS = {
  /** Open complaints one person may have with one teacher or center at a time. */
  open: 3,
  /** Days without an answer before the sender may take it to Lernova (M6.4b). */
  escalateDays: 3,
  /** Days after it was closed that the sender may still do so. */
  escalateClosedDays: 30,
} as const;

/** STAFF is about someone on the team: only the owner reads it. */
export const COMPLAINT_TOPICS = ['CONTENT', 'PAYMENT', 'STAFF', 'OTHER'] as const;
export type ComplaintTopic = (typeof COMPLAINT_TOPICS)[number];

/** A teacher or center the person may complain to: for themselves, or for a child they follow. */
export interface ComplaintPlace {
  slug: string;
  name: string;
  child: { id: string; name: string } | null;
}

export interface ComplaintSummary {
  id: string;
  /** NEW: waits for the team. ANSWERED: waits for the sender. CLOSED: final. */
  status: HelpStatus;
  topic: ComplaintTopic;
  /** The start of the first message. */
  preview: string;
  workspace: { slug: string; name: string };
  /** Who sent it, for the team. */
  sender: string | null;
  /** The child it is about; null when a student sent it for themselves. */
  child: string | null;
  /** With Lernova (M6.4b): NEW then waits for Lernova, and only it or the sender closes it. */
  escalated: boolean;
  messages: number;
  lastAt: string;
  createdAt: string;
}

export interface ComplaintDetail extends ComplaintSummary {
  thread: HelpMessage[];
  closedAt: string | null;
  /** Closed by the timer, not by a person. */
  closedByTimer: boolean;
  /** For the sender: it may go to Lernova now. */
  canEscalate: boolean;
}

export interface ComplaintQueuePage {
  data: ComplaintSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** A new complaint, sent as `multipart/form-data` with an optional `picture`. */
export const makeComplaintSchema = z.object({
  slug: z.string().min(1, 'REQUIRED').max(64, 'TOO_LONG'),
  childId: z.uuid('INVALID').optional(),
  topic: z.enum(COMPLAINT_TOPICS, { error: 'INVALID' }),
  body: z.string().trim().min(1, 'REQUIRED').max(HELP_LIMITS.body, 'TOO_LONG'),
});
export type MakeComplaint = z.infer<typeof makeComplaintSchema>;

export const complaintQueueSchema = z.object({
  status: z.enum(HELP_STATUSES).default('NEW'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
