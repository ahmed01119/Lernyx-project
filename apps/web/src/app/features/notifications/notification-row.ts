import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import type { NotificationItem, NotificationKind } from '@edu/shared';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { NATIVE_APP } from '../../core/native/native-app';
import { Icon, type IconName } from '../../shared/ui/icon';

const ICONS: Record<NotificationKind, IconName> = {
  RECEIPT_APPROVED: 'check',
  RECEIPT_REJECTED: 'alert',
  ACCESS_GRANTED: 'unlock',
  ACCESS_ENDING: 'clock',
  BOOK_EDITION: 'book',
  INSTALLMENT_DUE: 'wallet',
  INSTALLMENT_LATE: 'alert',
  GIFT_READY: 'gift',
  GIFT_USED: 'gift',
  GIFT_STOPPED: 'alert',
  REFERRAL_REWARD: 'percent',
  CONTENT_RELEASED: 'layers',
  HAND_IN_MARKED: 'homework',
  ATTEMPT_GRADED: 'exam',
  HELP_REPLIED: 'chat',
  LIVE_SOON: 'clock',
  LIVE_STARTED: 'live',
  RECEIPTS_WAITING: 'receipt',
  GRADING_WAITING: 'exam',
  HELP_WAITING: 'chat',
  HELP_ASSIGNED: 'user',
  HELP_ESCALATED: 'flag',
  HELP_LATE: 'clock',
  FAQ_DRAFTS: 'chat',
  ASSISTANT_CONCERN: 'alert',
  ASSISTANT_REPORTED: 'flag',
  FOLLOWUP_ALERTS: 'phone',
  FOLLOWUP_DUE: 'calendar',
  EXTRA_ATTEMPT: 'exam',
  GROUP_PLACE_OFFERED: 'calendar',
  GROUP_TRANSFERRED: 'calendar',
  GROUP_PLACE_ENDED: 'close',
  BOOKING_CONFIRMED: 'check',
  BOOKING_WAITLISTED: 'clock',
  BOOKING_DECLINED: 'close',
  BOOKING_EXPIRED: 'clock',
  WAITLIST_CALL: 'phone',
  BOOKING_REQUESTED: 'inbox',
  INVITATION: 'users',
  NEW_DEVICE: 'monitor',
  FILE_INFECTED: 'alert',
  FAMILY_LINKED: 'users',
  FAMILY_ENDED: 'users',
  FAMILY_WEEK: 'calendar',
  CENTER_ABSENT: 'ticket',
  CHILD_ABSENT: 'ticket',
  COMPLAINT_WAITING: 'flag',
  COMPLAINT_REPLIED: 'chat',
  COMPLAINT_CLOSED: 'check',
  COMPLAINT_ESCALATED: 'flag',
  COMPLAINT_PLATFORM_REPLIED: 'chat',
  COMPLAINT_PLATFORM_CLOSED: 'check',
  SESSION_CANCELLED: 'close',
  SESSION_RESTORED: 'calendar',
  SESSION_MAKEUP: 'calendar',
  SESSION_EXTRA: 'plus',
};

/** Kinds that fold while unread: their sentence has a plural form per count. */
const COUNTED = new Set<NotificationKind>([
  'CONTENT_RELEASED',
  'RECEIPTS_WAITING',
  'GRADING_WAITING',
  'HELP_WAITING',
  'HELP_LATE',
  'FAQ_DRAFTS',
  'ASSISTANT_REPORTED',
  'FOLLOWUP_ALERTS',
]);

/** Dates in the words (`endsOn`, a session's `day`) are calendar days. */
const DATE_PARAMS = ['endsOn', 'day'];
/** A session's `at` is a day and a time in Cairo (M5.7). */
const DATE_TIME_PARAMS = ['at'];
/** Session changes add their reason and room in sentences of their own, when there are any. */
const SESSION_CHANGES = new Set<NotificationKind>([
  'SESSION_CANCELLED',
  'SESSION_RESTORED',
  'SESSION_MAKEUP',
  'SESSION_EXTRA',
]);

/**
 * One notification: what happened in a title and a sentence, and how long ago. Words are
 * `notifications.kind.<KIND>.title` and `.body` (by count for folding kinds, plus `.until` when
 * an end date is known).
 */
@Component({
  selector: 'app-notification-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'flex items-start gap-3' },
  template: `
    <span
      class="mt-0.5 flex size-9 flex-none items-center justify-center rounded-full"
      [class]="item().read ? 'bg-row text-muted' : 'bg-accent-soft text-accent-text'"
    >
      <app-icon [name]="icon()" [size]="17" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="text-caption" [class]="item().read ? 'font-medium' : 'font-semibold'">{{
        text().title
      }}</span>
      <span class="text-tag text-muted">{{ text().body }}</span>
      <time class="text-tag text-muted" [attr.datetime]="item().at">{{ ago() }}</time>
    </span>
    @if (!item().read) {
      <span class="mt-2 size-2 flex-none rounded-full bg-accent" aria-hidden="true"></span>
    }
  `,
})
export class NotificationRow {
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly native = inject(NATIVE_APP);
  readonly item = input.required<NotificationItem>();

  protected readonly icon = computed(() => ICONS[this.item().kind] ?? 'bell');

  protected readonly text = computed(() => {
    const lang = this.language.lang();
    const { kind, count } = this.item();
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(this.item().params)) {
      if (v === null || v === '') continue;
      // Isolated, so an Arabic title keeps its order inside an English sentence and back.
      params[k] = DATE_PARAMS.includes(k)
        ? this.language.formatDate(String(v))
        : DATE_TIME_PARAMS.includes(k)
          ? this.language.formatDate(String(v), CAIRO_DATE_TIME)
          : `\u2068${v}\u2069`;
    }
    params['n'] = this.language.formatNumber(count);
    // The phone app says what opened, not that a payment was accepted (D124).
    const key =
      this.native && kind === 'RECEIPT_APPROVED'
        ? 'app.contentOpened'
        : `notifications.kind.${kind}`;
    const t = (k: string): string => this.transloco.translate(`${key}.${k}`, params, lang);
    let body = COUNTED.has(kind)
      ? t(`body.${new Intl.PluralRules(lang).select(count)}`)
      : t('body');
    // A picture has no name to say.
    if (kind === 'FILE_INFECTED' && !params['file']) body = t('picture');
    if (params['endsOn']) body += ' ' + t('until');
    if (SESSION_CHANGES.has(kind)) {
      if (params['reason']) body += ' ' + t('reason');
      if (params['room']) body += ' ' + t('room');
    }
    return { title: t('title'), body };
  });

  /** «قبل 5 دقائق» for the last week, the date after that. */
  protected readonly ago = computed(() => relativeTime(this.item().at, this.language.intlLocale()));
}
