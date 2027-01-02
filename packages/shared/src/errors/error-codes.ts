// Stable error codes returned in Problem Details responses (section 9.3).
// The web app translates each code into Arabic and English; never rename a code once released.
export const ERROR_CODES = [
  // Generic
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
  // The phone app is older than the API still serves (M11.1).
  'APP_UPDATE_REQUIRED',
  // Authentication (M0.3)
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_IDENTIFIER_TAKEN',
  'AUTH_ACCOUNT_NOT_FOUND',
  'AUTH_ACCOUNT_SUSPENDED',
  // Closed by its owner and not erased yet: signing in with `restore` brings it back (M11.2).
  'AUTH_ACCOUNT_CLOSED',
  // The owner of a teacher's or center's workspace, or a Super Admin, cannot close the account.
  'ACCOUNT_OWNS_WORKSPACE',
  'ACCOUNT_IS_ADMIN',
  // "Download my data" was used in the last 24 hours (M12.5).
  'ACCOUNT_DATA_ONCE_A_DAY',
  'AUTH_WEAK_PASSWORD',
  'AUTH_OTP_INVALID',
  'AUTH_OTP_EXPIRED',
  'AUTH_OTP_TOO_MANY_ATTEMPTS',
  'AUTH_OTP_RESEND_TOO_SOON',
  'AUTH_OTP_DELIVERY_FAILED',
  'AUTH_DEVICE_MISMATCH',
  'AUTH_DEVICE_LIMIT_REACHED',
  'AUTH_SESSION_EXPIRED',
  'AUTH_SESSION_REVOKED',
  'AUTH_REFRESH_STALE',
  'AUTH_CSRF_FAILED',
  'AUTH_IDENTIFIER_ALREADY_SET',
  // Workspaces and access (M0.4)
  'WORKSPACE_REQUIRED',
  'WORKSPACE_NOT_FOUND',
  'WORKSPACE_PENDING_APPROVAL',
  'WORKSPACE_REJECTED',
  'WORKSPACE_SUSPENDED',
  'PERMISSION_DENIED',
  'CANNOT_GRANT_UNHELD_PERMISSION',
  'OWNER_IMMUTABLE',
  'SLUG_TAKEN',
  'TEACHER_EMAIL_REQUIRED',
  'TEACHER_WORKSPACE_EXISTS',
  // Centers (M5.1): one center per account; branch and room routes need a center workspace.
  'CENTER_WORKSPACE_EXISTS',
  'CENTER_ONLY',
  'BRANCH_NOT_FOUND',
  'BRANCH_NAME_TAKEN',
  'ROOM_NOT_FOUND',
  'ROOM_NAME_TAKEN',
  'ROOM_LIMIT',
  'BRANCH_ARCHIVED',
  'TEACHER_NOT_FOUND',
  'TEACHER_NOT_SUSPENDED',
  'GROUP_NOT_FOUND',
  'GROUP_ARCHIVED',
  // M5.5a: students in groups.
  'ALREADY_ENROLLED',
  'GROUP_FULL',
  // M5.5b: waitlists.
  'ALREADY_WAITING',
  'GROUP_HAS_PLACES',
  'OFFER_ENDED',
  'WAITLIST_ENTRY_NOT_FOUND',
  // M5.5c: transfers and withdrawals.
  'ENROLLMENT_NOT_FOUND',
  // M5.5d: booking from the center's page.
  'BOOKINGS_CLOSED',
  'ALREADY_REQUESTED',
  'TOO_MANY_BOOKINGS',
  'BOOKING_NOT_FOUND',
  'BOOKING_ENDED',
  // M5.6a: attendance.
  'SESSION_NOT_FOUND',
  'ATTENDANCE_NOT_OPEN',
  'ATTENDANCE_LOCKED',
  'STUDENT_NOT_IN_GROUP',
  // M5.6b: the door.
  'NO_SESSION_NOW',
  // Cancellations and make-ups (M5.7)
  'SESSION_CANCELLED',
  'SESSION_STARTED',
  'SESSION_NOT_CANCELLED',
  'MAKEUP_EXISTS',
  // Cash at the desk (M5.8)
  'CENTER_RECEIPT_NOT_FOUND',
  'RECEIPT_VOIDED',
  'VOID_NEEDS_ADJUST',
  'DUE_NOT_FOUND',
  'DISCOUNT_TOO_BIG',
  'SCHEDULE_CONFLICT',
  'NO_ACADEMIC_YEAR',
  'APPLICATION_NOT_EDITABLE',
  'ROLE_NOT_FOUND',
  'MEMBER_NOT_FOUND',
  'ALREADY_MEMBER',
  'INVITATION_NOT_FOUND',
  'INVITATION_EXPIRED',
  'INVITATION_EMAIL_MISMATCH',
  'STUDENT_NOT_FOUND',
  'DEVICE_NOT_FOUND',
  // Platform administration (M0.5)
  'ADMIN_MFA_REQUIRED',
  'ADMIN_MFA_INVALID',
  'WORKSPACE_STATUS_CONFLICT',
  'PLAN_NOT_FOUND',
  'PLAN_LIMIT_REACHED',
  'SUBSCRIPTION_INACTIVE',
  'TAXONOMY_ITEM_NOT_FOUND',
  'GRADE_NOT_FOUND',
  // Content (M1)
  'COURSE_NOT_FOUND',
  'UNIT_NOT_FOUND',
  'LESSON_NOT_FOUND',
  'COURSE_LIMIT_REACHED',
  // The item changed since the client read it (section 9.5): reload, then retry.
  'VERSION_CONFLICT',
  'OUTLINE_CHANGED',
  'COURSE_EMPTY',
  'COURSE_STATUS_CONFLICT',
  // Lesson media (M1.2)
  'MEDIA_NOT_FOUND',
  'MEDIA_NOT_READY',
  'MEDIA_LIMIT_REACHED',
  'STORAGE_LIMIT_REACHED',
  // The file's content is not what its name says (checked from its first bytes).
  'MEDIA_INVALID_FILE',
  // Scanned for malware before anyone but its sender opens it (M12.3b).
  'FILE_BEING_SCANNED',
  'FILE_INFECTED',
  'UPLOAD_INCOMPLETE',
  'UPLOAD_OFFSET_MISMATCH',
  'UPLOAD_EXPIRED',
  // Public page (M1.4): the photo is not a JPEG, PNG or WebP picture, or is too large.
  'PHOTO_INVALID',
  'PHOTO_TOO_LARGE',
  // Watching (M1.5): the lesson is for subscribers only, or a lesson without videos was asked to play.
  'LESSON_LOCKED',
  'LESSON_HAS_VIDEO',
  // Books (M1.6)
  'BOOK_NOT_FOUND',
  'BOOK_NO_FILE',
  // Reading (M2.4b): held by no one signed in here, and a file replaced while it was open.
  'BOOK_LOCKED',
  'BOOK_FILE_CHANGED',
  'BOOK_EDITION_GIVEN',
  'BOOK_FILE_INVALID',
  'BOOK_FILE_ENCRYPTED',
  'BOOK_STATUS_CONFLICT',
  'BOOKS_LIMIT_REACHED',
  // Sales (M2)
  'PRICE_NOT_FOUND',
  'ACCESS_EXISTS',
  'ACCESS_NOT_FOUND',
  'COURSE_HAS_BUYERS',
  'BOOK_HAS_BUYERS',
  'CODE_BATCH_NOT_FOUND',
  'ACCESS_CODE_NOT_FOUND',
  'COURSE_HAS_CODES',
  'BOOK_HAS_CODES',
  // Using a code (M2.2b). Only CODE_NOT_FOUND counts as a wrong try.
  'CODE_NOT_FOUND',
  'CODE_TRIES_EXCEEDED',
  'CODE_USED',
  'CODE_DISABLED',
  'CODE_EXPIRED',
  // The code stays usable after these four.
  'CODE_NOT_OPEN',
  'CODE_ADDS_NOTHING',
  'TEACHER_UNAVAILABLE',
  'STUDENT_BANNED',
  'STUDENT_ACCOUNT_REQUIRED',
  // Manual transfers (M2.3)
  'TRANSFER_ACCOUNT_NOT_FOUND',
  'TRANSFER_ACCOUNTS_LIMIT',
  'TRANSFER_ACCOUNT_EXISTS',
  'PAYMENT_NOT_FOUND',
  // Sending a receipt: the price moved, nothing to buy here now, or one is already waiting.
  'PRICE_CHANGED',
  'PAYMENT_NOT_OFFERED',
  'PAYMENT_PENDING',
  // The teacher already accepted a payment with this operation number.
  'RECEIPT_REFERENCE_USED',
  // Reviewing: someone answered it first, or its access would add nothing to what the student has.
  'PAYMENT_REVIEWED',
  'PAYMENT_ADDS_NOTHING',
  'COURSE_HAS_RECEIPTS',
  // Bundles (M8.2). The last: the teacher changed it while the student was paying.
  'BUNDLE_NOT_FOUND',
  'BUNDLES_LIMIT',
  'BUNDLE_CHANGED',
  // Installments (M8.3): plans the team follows.
  'INSTALLMENT_PLAN_NOT_FOUND',
  'INSTALLMENT_RECEIPT_WAITING',
  // Gifts (M8.4)
  'GIFT_NOT_FOUND',
  'GIFT_ACCOUNT_REQUIRED',
  'REFERRAL_NOT_FOUND',
  // Coupons (M8.1): managing them, then trying one while paying.
  'COUPON_EXISTS',
  'COUPONS_LIMIT',
  'COUPON_NOT_FOUND',
  'COUPON_EXPIRED',
  'COUPON_USED_UP',
  'COUPON_ALREADY_USED',
  'COUPON_NOT_FOR_THIS',
  'BOOK_HAS_RECEIPTS',
  // Course ratings (M2.4c)
  'REVIEW_NOT_FOUND',
  // Not a student of the course, or not enough lessons finished yet.
  'REVIEW_NOT_ALLOWED',
  'REVIEW_HIDDEN',
  'REVIEW_REPORTED',
  // A teacher's own platform (M2.5).
  'PLATFORM_NOT_ALLOWED',
  'PLATFORM_NOT_FOUND',
  'PLATFORM_ADDRESS_TAKEN',
  'PLATFORM_LOGO_NEEDED',
  'PLATFORM_LOGO_INVALID',
  'PLATFORM_NO_REQUEST',
  'PLATFORM_SUSPENDED',
  // Exams (M3).
  'EXAM_NOT_FOUND',
  'QUESTION_NOT_FOUND',
  'QUESTION_IN_BANK',
  'EXAM_LIMIT_REACHED',
  // Someone added or removed a question meanwhile.
  'QUESTIONS_CHANGED',
  'QUESTION_IMAGE_INVALID',
  'QUESTION_IMAGE_TOO_LARGE',
  // Taking an exam (M3.2): before or after its window, no attempts left, the course needed first,
  // the attempt not the student's, or already over; the teacher's team previews in the console.
  'EXAM_NOT_OPEN',
  'EXAM_CLOSED',
  'EXAM_ATTEMPTS_USED',
  'EXAM_LOCKED',
  'EXAM_STAFF_PREVIEW',
  'ATTEMPT_NOT_FOUND',
  'ATTEMPT_FINISHED',
  // Marking (M3.3a): the answer is not a written answer of a submitted attempt in this workspace.
  'ANSWER_NOT_FOUND',
  // Course order (M3.4): an earlier lesson or exam is not finished; `before` names it.
  'ORDER_LOCKED',
  // Assignments (M3.5): not found, handing in after the due time once the teacher closed late
  // hand-ins, a hand-in already marked, or a file that is not a picture or a PDF.
  'ASSIGNMENT_NOT_FOUND',
  'ASSIGNMENT_CLOSED',
  'ASSIGNMENT_LOCKED',
  'ASSIGNMENT_STAFF_PREVIEW',
  'HAND_IN_MARKED',
  'HAND_IN_NOT_FOUND',
  'HAND_IN_FILE_INVALID',
  'HAND_IN_FILE_TOO_LARGE',
  // M3.5b and D90: an assignment's type once something is handed in; starting an exam again after
  // asking for its right answers; asking for them while an attempt is going on.
  'ASSIGNMENT_TYPE_LOCKED',
  // Live classes (M7.1).
  'LIVE_NOT_FOUND',
  'LIVE_NOT_READY',
  'LIVE_UNAVAILABLE',
  'LIVE_NO_TIME',
  'LIVE_TOO_EARLY',
  'LIVE_TOO_LATE',
  'LIVE_TIME_LOCKED',
  'LIVE_NOT_OPEN',
  'LIVE_LOCKED',
  'LIVE_NOT_IN_ROOM',
  'LIVE_RECORDING_ON',
  'LIVE_RECORDING_NOT_FOUND',
  'EXAM_ANSWERS_SEEN',
  'ATTEMPT_IN_PROGRESS',
  // Help requests (M4.3): not found, too many open ones with one teacher, a closed one, a
  // question whose review is not shown yet, the team asking its own teacher, or a picture that is
  // not a picture or is larger than 5 MB.
  'HELP_NOT_FOUND',
  'HELP_OPEN_LIMIT',
  'HELP_CLOSED',
  'HELP_QUESTION_HIDDEN',
  'HELP_STAFF',
  'HELP_PICTURE_INVALID',
  'HELP_TAKEN',
  'HELP_ASSIGNEE_INVALID',
  'SAVED_REPLY_LIMIT',
  'SAVED_REPLY_NOT_FOUND',
  // Common questions (M10.1)
  'FAQ_LIMIT',
  'FAQ_NOT_FOUND',
  'AI_UNAVAILABLE',
  // A student's summary (M10.2): the month's AI is used up on the platform or here, too few marks,
  // nothing new since the last one, one being written, or what came back could not be used.
  'AI_LIMIT',
  'SUMMARY_LIMIT',
  'SUMMARY_TOO_EARLY',
  'SUMMARY_UP_TO_DATE',
  'SUMMARY_RUNNING',
  'SUMMARY_FAILED',
  // Questions drafted with AI (M10.3a): the workspace's month is used up, too many drafts wait to
  // be read, some are being written, nothing usable came back, or the draft is gone.
  'QUESTION_DRAFTS_LIMIT',
  'QUESTION_DRAFTS_WAITING',
  'QUESTION_DRAFTS_RUNNING',
  'QUESTION_DRAFTS_FAILED',
  'QUESTION_DRAFT_NOT_FOUND',
  // A reply drafted with AI (M10.3b): the workspace's month is used up, one is being written for
  // this request, nothing usable came back, the exam's answers are still hidden from the student,
  // or the request does not wait for an answer.
  'REPLY_DRAFTS_LIMIT',
  'REPLY_DRAFT_RUNNING',
  'REPLY_DRAFT_FAILED',
  'REPLY_DRAFT_EXAM',
  'REPLY_DRAFT_ANSWERED',
  // The student's assistant (M10.4a): the student's grade is not one it is for, or a student's own
  // account cannot agree for another.
  'ASSISTANT_GRADE',
  'ASSISTANT_NOT_PARENT',
  // The assistant itself (M10.4b): not offered here now, an exam is open, the student's day or the
  // teacher's month is used up, the conversation is over, one question at a time, no answer came.
  'ASSISTANT_CLOSED',
  'ASSISTANT_EXAM',
  'ASSISTANT_DAY',
  'ASSISTANT_MONTH',
  'ASSISTANT_ENDED',
  'ASSISTANT_BUSY',
  'ASSISTANT_FAILED',
  'ASSISTANT_NOT_FOUND',
  // Complaints (M6.4): not found, a closed one, or too many open ones with one teacher.
  'COMPLAINT_NOT_FOUND',
  'COMPLAINT_CLOSED',
  'COMPLAINT_OPEN_LIMIT',
  // Not to be taken to Lernova (yet), or closed by the team once it is there (M6.4b).
  'COMPLAINT_NOT_ESCALATABLE',
  'COMPLAINT_WITH_PLATFORM',
  // Student follow-up (M4.4a): no open follow-up for the student, or another member holds it.
  'FOLLOWUP_NOT_FOUND',
  'REPORT_TOO_LARGE',
  'FOLLOWUP_TAKEN',
  // The student's page (M4.4b): not a student of this teacher; a note gone or not the member's;
  // too many notes; an extra attempt at an exam the student no longer holds, after they saw the
  // right answers, past the limit, or for a closed exam without a closing time of their own.
  'STUDENT_NOT_FOUND',
  'STUDENT_NOTE_NOT_FOUND',
  'STUDENT_NOTE_LIMIT',
  'EXTRA_ATTEMPT_NOT_HELD',
  'EXTRA_ATTEMPT_ANSWERS_SEEN',
  'EXTRA_ATTEMPT_LIMIT',
  'EXTRA_ATTEMPT_NEEDS_CLOSE',
  // Parents (M6.1): a code that is wrong, used or too old, or the account's own; the most parents
  // or children; someone not linked.
  'PARENT_CODE_NOT_FOUND',
  'PARENT_CODE_OWN',
  'PARENT_LIMIT',
  'PARENT_NOT_FOUND',
  'CHILD_ALREADY_ADDED',
  'CHILD_LIMIT',
  'CHILD_NOT_FOUND',
  'WHATSAPP_NOT_READY',
  'PHONE_REQUIRED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** Field-level validation codes used in `errors[].code`. */
export const FIELD_ERROR_CODES = [
  'REQUIRED',
  'INVALID',
  'INVALID_IDENTIFIER',
  'TOO_SHORT',
  'TOO_LONG',
  'PASSWORD_TOO_SHORT',
  'PASSWORD_TOO_COMMON',
  // Not the account's password (closing the account, M11.2).
  'WRONG_PASSWORD',
  'TERMS_NOT_ACCEPTED',
  // Identifier already used by another account.
  'TAKEN',
  'EMAIL_REQUIRED',
  'INVALID_PHONE',
  'INVALID_SLUG',
  'SLUG_RESERVED',
  'FILE_TYPE_NOT_ALLOWED',
  'FILE_TOO_LARGE',
  // Not a link to the named social network (public page, M1.4).
  'INVALID_LINK',
  // Not 12 letters and digits of an access code (M2.2b).
  'INVALID_CODE',
  // Not 8 letters and digits of a parent code (M6.1).
  'INVALID_PARENT_CODE',
  // Not a mobile number or InstaPay address; not an operation number (M2.3).
  'INVALID_ACCOUNT',
  'INVALID_REFERENCE',
  // Not 3 to 20 English letters and digits (a coupon, M8.1).
  'INVALID_COUPON',
  // Exams (M3.1): a close time before the open time; too few options; the right answers.
  'BEFORE_OPEN',
  'TOO_FEW',
  'TOO_MANY',
  'ONE_CORRECT',
  'NO_CORRECT',
  // More marks than the question is worth (M3.3a).
  'TOO_HIGH',
] as const;

export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];

/** Body of every error response: RFC 9457 Problem Details plus a stable `code`. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  traceId?: string;
  /** Field codes are FIELD_ERROR_CODES; typed as string so older clients tolerate new codes. */
  errors?: { field: string; code: string }[];
  [extension: string]: unknown;
}
