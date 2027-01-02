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
  // A new edition of a book they hold is theirs too (M9.2).
  'BOOK_EDITION',
  // A part of a price is due in a few days, or was due and access stops soon (M8.3).
  'INSTALLMENT_DUE',
  'INSTALLMENT_LATE',
  // To whoever paid for a gift (M8.4): its code is ready, was used, or the teacher stopped it.
  'GIFT_READY',
  'GIFT_USED',
  'GIFT_STOPPED',
  // A friend they invited paid for something: a coupon for them (M8.5).
  'REFERRAL_REWARD',
  'CONTENT_RELEASED',
  'HAND_IN_MARKED',
  'ATTEMPT_GRADED',
  'HELP_REPLIED',
  'EXTRA_ATTEMPT',
  // A place in a center group offered from its waitlist (M5.5b).
  'GROUP_PLACE_OFFERED',
  // The desk moved the student to another group, or ended their place (M5.5c).
  'GROUP_TRANSFERRED',
  'GROUP_PLACE_ENDED',
  // The desk answered a booking request, or nobody did in 7 days (M5.5d).
  'BOOKING_CONFIRMED',
  'BOOKING_WAITLISTED',
  'BOOKING_DECLINED',
  'BOOKING_EXPIRED',
  // Marked absent from a center session, when its attendance closed (M5.6c).
  'CENTER_ABSENT',
  // A center session cancelled, brought back, or a make-up or added one set (M5.7): to the
  // group's students, their parents and its teacher.
  'SESSION_CANCELLED',
  'SESSION_RESTORED',
  'SESSION_MAKEUP',
  'SESSION_EXTRA',
  // A live class starts within half an hour, or the teacher opened it (M7.2).
  'LIVE_SOON',
  'LIVE_STARTED',
  // To the team
  'RECEIPTS_WAITING',
  'GRADING_WAITING',
  'HELP_WAITING',
  'HELP_ASSIGNED',
  'HELP_ESCALATED',
  'HELP_LATE',
  // AI drafted common questions from help requests (M10.1).
  'FAQ_DRAFTS',
  // The student's assistant (M10.4b): to the owner, a student wrote of danger; to the team, an
  // answer was reported.
  'ASSISTANT_CONCERN',
  'ASSISTANT_REPORTED',
  'FOLLOWUP_ALERTS',
  'FOLLOWUP_DUE',
  // A place offered to a waiting student with no account: the desk calls them (M5.5b).
  'WAITLIST_CALL',
  // A student asked for a place from the center's page (M5.5d).
  'BOOKING_REQUESTED',
  // To the person
  'INVITATION',
  'NEW_DEVICE',
  // A file they sent was deleted: the scan found malware in it (M12.3b).
  'FILE_INFECTED',
  // Between parents and students (M6.1)
  'FAMILY_LINKED',
  'FAMILY_ENDED',
  // To parents, every week (M6.2)
  'FAMILY_WEEK',
  // To parents: their child was marked absent from a center session (M5.6c).
  'CHILD_ABSENT',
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
