import { z } from 'zod';

// In-app notifications (M4.2, D91): one row per person, written in the same transaction as the
// change it tells about, or by the worker for what happens with time (releases, endings).

/** What a notification tells about. Its words are `notifications.kind.<KIND>` in the web app. */
export const NOTIFICATION_KINDS = [
  // To students
  'RECEIPT_APPROVED',
  'RECEIPT_REJECTED',
  'ACCESS_GRANTED',
  'ACCESS_ENDING',
  'CONTENT_RELEASED',
  'HAND_IN_MARKED',
  'ATTEMPT_GRADED',
  'HELP_REPLIED',
  'EXTRA_ATTEMPT',
  // To the team
  'RECEIPTS_WAITING',
  'GRADING_WAITING',
  'HELP_WAITING',
  'HELP_ASSIGNED',
  'HELP_ESCALATED',
  'HELP_LATE',
  'FOLLOWUP_ALERTS',
  'FOLLOWUP_DUE',
  // To the person
  'INVITATION',
  'NEW_DEVICE',
  // Between parents and students (M6.1)
  'FAMILY_LINKED',
  'FAMILY_ENDED',
  // To parents, every week (M6.2)
  'FAMILY_WEEK',
  // Complaints (M6.4): to the team, then to whoever sent one
  'COMPLAINT_WAITING',
  'COMPLAINT_REPLIED',
  'COMPLAINT_CLOSED',
  // One taken to Lernova (M6.4b): to the team, then Lernova's answers to both sides
  'COMPLAINT_ESCALATED',
  'COMPLAINT_PLATFORM_REPLIED',
  'COMPLAINT_PLATFORM_CLOSED',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * Values the words use, e.g. a course title or the teacher's name. Only plain text and numbers:
 * the web app puts them into the sentence.
 */
export type NotificationParams = Record<string, string | number | null>;

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  params: NotificationParams;
  /** Where opening it goes inside the web app, or null. */
  link: string | null;
  /** How many like it were folded into this one while it was unread (e.g. receipts waiting). */
  count: number;
  read: boolean;
  /** When it last changed: a folded one moves up when another joins it. */
  at: string;
}

export interface NotificationPage {
  data: NotificationItem[];
  nextCursor: string | null;
  unread: number;
}

export const notificationsQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
