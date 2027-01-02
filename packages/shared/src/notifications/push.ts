import { z } from 'zod';
import type { Locale } from '../i18n/locale-codes.js';
import type { NotificationKind, NotificationParams } from './notification.schemas.js';

// Notifications on the phone (M11.3, D124 rule 10). They pass through Google and Apple and show on
// a locked screen, so they say only what happened and the teacher's or center's name.

/**
 * The kinds that also go to the phone: a student's, a parent's, and an account's own. Not here: what
 * is about paying (`SELLING_NOTIFICATIONS`) and what is the team's, whose work is on the website.
 */
export const PUSH_TEXTS: Partial<Record<NotificationKind, Record<Locale, string>>> = {
  // The app says what opened, not that a payment was accepted.
  RECEIPT_APPROVED: { ar: 'فُتح لك محتوى جديد', en: 'New content is open to you' },
  ACCESS_GRANTED: { ar: 'فُتح لك محتوى جديد', en: 'New content is open to you' },
  ACCESS_ENDING: { ar: 'محتوى في حسابك ينتهي قريبًا', en: 'Some of your content ends soon' },
  BOOK_EDITION: { ar: 'طبعة جديدة من كتاب لديك', en: 'A new edition of a book you have' },
  CONTENT_RELEASED: { ar: 'أُضيف محتوى جديد', en: 'New content was added' },
  HAND_IN_MARKED: { ar: 'صُحّح واجبك', en: 'Your assignment was marked' },
  ATTEMPT_GRADED: { ar: 'اكتمل تصحيح امتحانك', en: 'Your exam is fully marked' },
  HELP_REPLIED: { ar: 'وصل رد على سؤالك', en: 'Your question has an answer' },
  EXTRA_ATTEMPT: { ar: 'أُضيفت لك محاولة امتحان', en: 'You got an extra exam attempt' },
  GROUP_PLACE_OFFERED: { ar: 'خلا مكان لك في مجموعة', en: 'A place opened for you' },
  GROUP_TRANSFERRED: { ar: 'نُقلت إلى مجموعة أخرى', en: 'You were moved to another group' },
  GROUP_PLACE_ENDED: { ar: 'انتهى تسجيلك في مجموعة', en: 'Your place in a group ended' },
  BOOKING_CONFIRMED: { ar: 'تم تأكيد حجزك', en: 'Your booking is confirmed' },
  BOOKING_WAITLISTED: { ar: 'أُضفت لقائمة الانتظار', en: 'You are on the waitlist' },
  BOOKING_DECLINED: { ar: 'وصل رد على طلب حجزك', en: 'Your booking request has an answer' },
  BOOKING_EXPIRED: { ar: 'انتهى طلب الحجز', en: 'Your booking request ended' },
  LIVE_SOON: { ar: 'حصة مباشرة بعد قليل', en: 'Live class soon' },
  LIVE_STARTED: { ar: 'بدأت الحصة المباشرة', en: 'The live class has started' },
  NEW_DEVICE: { ar: 'دخول إلى حسابك من جهاز جديد', en: 'Sign-in from a new device' },
  FILE_INFECTED: { ar: 'حُذف ملف أرسلته', en: 'A file you sent was deleted' },
  FAMILY_LINKED: { ar: 'ولي أمر يتابعك الآن', en: 'A parent now follows you' },
  FAMILY_ENDED: { ar: 'انتهت المتابعة بينكما', en: 'Following ended' },
  FAMILY_WEEK: { ar: 'ملخص الأسبوع جاهز', en: 'The weekly summary is ready' },
  COMPLAINT_REPLIED: { ar: 'وصل رد على شكواك', en: 'Your complaint has a reply' },
  COMPLAINT_CLOSED: { ar: 'أُغلقت شكواك', en: 'Your complaint was closed' },
  COMPLAINT_PLATFORM_REPLIED: { ar: 'وصل رد على شكواك', en: 'Your complaint has a reply' },
  COMPLAINT_PLATFORM_CLOSED: { ar: 'أُغلقت شكواك', en: 'Your complaint was closed' },
  // A locked screen shows neither the child's name nor the group (M5.6c).
  CENTER_ABSENT: { ar: 'سُجّل غيابك عن حصة', en: 'You were marked absent from a session' },
  CHILD_ABSENT: { ar: 'غياب عن حصة في المركز', en: 'An absence from a center session' },
  SESSION_CANCELLED: { ar: 'أُلغيت حصة', en: 'A session was cancelled' },
  SESSION_RESTORED: { ar: 'عادت حصة كانت ملغاة', en: 'A cancelled session is back on' },
  SESSION_MAKEUP: { ar: 'حصة تعويضية', en: 'A make-up session' },
  SESSION_EXTRA: { ar: 'حصة إضافية', en: 'An extra session' },
};

/** Not the ones sent to a team member (some kinds go to both sides): those open in a workspace. */
export function goesToPhone(kind: NotificationKind, link: string | null): boolean {
  return kind in PUSH_TEXTS && !link?.startsWith('/w/');
}

export interface PushText {
  title: string;
  body: string;
}

/** Undefined for a kind that does not go to the phone. */
export function pushText(
  kind: NotificationKind,
  params: NotificationParams,
  locale: Locale,
): PushText | undefined {
  const title = PUSH_TEXTS[kind]?.[locale];
  if (!title) return undefined;
  const from = params['workspace'];
  return {
    title,
    body: typeof from === 'string' && from ? from : locale === 'ar' ? 'ليرنُفا' : 'Lernova',
  };
}

/** A phone that takes notifications for the account signed in on it. */
export const pushDeviceSchema = z.object({
  /** The app's Firebase installation id. */
  installationId: z
    .string()
    .min(10, 'INVALID')
    .max(200, 'INVALID')
    .regex(/^[\w:-]+$/, 'INVALID'),
  /** The app's language, which is what they are written in. */
  locale: z.enum(['ar', 'en']),
});
export type PushDevice = z.input<typeof pushDeviceSchema>;
