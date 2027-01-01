import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { StudentPayment } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { LxAccessPipe, LxMoneyPipe, LxPartPipe } from '../commerce/price-text';
import { GiftCode } from '../gifts/gift-code';
import { PaymentChip } from './payment-chip';
import { PaymentsApi, TARGET_PART } from './payments.api';

/** One of the student's payments (M2.3): what was sent, where it stands, and what to do next. */
@Component({
  selector: 'app-payment-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    LxAccessPipe,
    LxPartPipe,
    Alert,
    Button,
    Icon,
    PaymentChip,
    GiftCode,
  ],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6' },
  template: `
    @let p = payment();
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-col gap-0.5">
        <strong class="text-heading font-semibold break-words"
          ><bdi>{{ p.target.title }}</bdi></strong
        >
        <span class="text-caption text-muted"
          ><bdi>{{ p.teacher.name }}</bdi></span
        >
        @if (p.gift) {
          <span class="flex items-center gap-1.5 text-caption"
            ><app-icon name="gift" [size]="14" />{{ 'gifts.label' | transloco }}</span
          >
        }
      </div>
      <app-payment-chip [state]="p.state" />
    </div>

    @if (p.items.length) {
      <!-- What was in the bundle when it was paid for (M8.2) -->
      <ul class="m-0 flex list-none flex-col gap-1.5 p-0 text-caption">
        @for (i of p.items; track i.id) {
          <li class="flex items-center gap-2">
            <app-icon
              [name]="i.kind === 'COURSE' ? 'layers' : 'book'"
              [size]="14"
              class="flex-none text-muted"
            />
            <span class="min-w-0 break-words"
              ><bdi>{{ i.title }}</bdi></span
            >
          </li>
        }
      </ul>
    }

    @switch (p.state) {
      @case ('PENDING') {
        <p class="m-0 text-body">
          {{ (p.gift ? 'gifts.pendingBody' : 'payments.pendingBody') | transloco }}
        </p>
      }
      @case ('APPROVED') {
        @if (p.gift; as gift) {
          @if (gift.code; as code) {
            <app-gift-code [code]="code" [title]="p.target.title" [teacher]="p.teacher.name" />
          } @else {
            <p class="num m-0 text-body">
              {{
                'gifts.mine.' + gift.state | transloco: { date: (gift.usedAt | lxDate: usedDay) }
              }}
            </p>
          }
        } @else {
          <p class="m-0 text-body">
            {{ (p.installment ? 'installments.accepted' : 'payments.approvedBody') | transloco }}
          </p>
        }
      }
      @case ('REJECTED') {
        <app-alert>
          <strong class="block font-semibold">{{
            'payments.reason.' + p.rejectReason | transloco
          }}</strong>
          @if (p.reviewNote) {
            <span class="block whitespace-pre-line"
              ><bdi>{{ p.reviewNote }}</bdi></span
            >
          }
        </app-alert>
      }
    }

    <dl class="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-caption sm:grid-cols-3">
      <div class="flex flex-col">
        <dt class="text-muted">{{ 'payments.amount' | transloco }}</dt>
        <dd class="num m-0 font-medium">
          {{ p.pricePiasters | lxMoney }}
          @if (p.installment; as part) {
            <span class="block font-normal text-muted">{{ part | lxPart }}</span>
          }
          @if (p.coupon; as c) {
            <span class="block font-normal text-muted"
              ><bdi>{{ c.code }}</bdi> ·
              {{
                'payments.coupon.saved' | transloco: { amount: (c.discountPiasters | lxMoney) }
              }}</span
            >
          }
        </dd>
      </div>
      <div class="flex flex-col">
        <dt class="text-muted">{{ 'payments.method.' + p.method | transloco }}</dt>
        <dd class="num m-0 font-medium break-all">
          <bdi>{{ p.paidTo }}</bdi>
        </dd>
      </div>
      <div class="flex flex-col">
        <dt class="text-muted">{{ 'payments.reference' | transloco }}</dt>
        <dd class="num m-0 font-medium break-all">
          <bdi>{{ p.reference }}</bdi>
        </dd>
      </div>
      <div class="flex flex-col">
        <dt class="text-muted">{{ 'payments.sentAt' | transloco }}</dt>
        <dd class="num m-0 font-medium">{{ p.createdAt | lxDate: moment }}</dd>
      </div>
      <div class="col-span-2 flex flex-col">
        <dt class="text-muted">{{ 'pricing.accessLabel' | transloco }}</dt>
        <dd class="num m-0 font-medium">
          {{ p.access | lxAccess: (p.gift ? 'CODE' : 'RECEIPT') }}
        </dd>
      </div>
    </dl>

    @if (error(); as e) {
      <app-alert>{{ e | transloco }}</app-alert>
    }

    <div class="flex flex-wrap items-center gap-2">
      @if (p.state === 'APPROVED' && !p.gift) {
        <a appButton variant="accent" size="sm" [routerLink]="page()">{{
          'redeem.open.' + p.target.kind | transloco
        }}</a>
      }
      @if (p.state === 'REJECTED' && retry()) {
        <a
          appButton
          variant="accent"
          size="sm"
          [routerLink]="payPath()"
          [queryParams]="p.gift ? { gift: 'true' } : null"
          >{{ 'payments.again' | transloco }}</a
        >
      }
      <button
        appButton
        type="button"
        variant="outline"
        size="sm"
        [loading]="opening()"
        (click)="openPicture()"
      >
        <app-icon name="receipt" [size]="15" />{{ 'payments.seePicture' | transloco }}
      </button>
      @if (p.state === 'PENDING') {
        @if (confirming()) {
          <span class="text-caption text-muted">{{ 'payments.cancelConfirm' | transloco }}</span>
          <button
            appButton
            type="button"
            variant="ink"
            size="sm"
            [loading]="cancelling()"
            (click)="cancel()"
          >
            {{ 'payments.cancelYes' | transloco }}
          </button>
          <button appButton type="button" variant="ghost" size="sm" (click)="confirming.set(false)">
            {{ 'payments.cancelNo' | transloco }}
          </button>
        } @else {
          <button appButton type="button" variant="ghost" size="sm" (click)="confirming.set(true)">
            {{ 'payments.cancel' | transloco }}
          </button>
        }
      }
    </div>
  `,
})
export class PaymentCard {
  private readonly api = inject(PaymentsApi);
  /** A parent sees their gifts in their own area (M8.4). */
  private readonly area = inject(Router).url.startsWith('/family') ? '/family/pay' : '/learn/pay';

  readonly payment = input.required<StudentPayment>();
  /** Offer to send another receipt after a refusal; off where the form already shows. */
  readonly retry = input(true);
  /** Withdrawn, or answered meanwhile: the list should be read again. */
  readonly changed = output();

  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly usedDay = { dateStyle: 'medium' } as const;
  protected readonly opening = signal(false);
  protected readonly confirming = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly address = computed(() => {
    const p = this.payment();
    return [p.teacher.slug, TARGET_PART[p.target.kind], p.target.id];
  });
  /** What it opened: a bundle's courses and books are all in the student's library. */
  protected readonly page = computed(() =>
    this.payment().target.kind === 'BUNDLE' ? ['/learn/library'] : ['/t', ...this.address()],
  );
  protected readonly payPath = computed(() => [this.area, ...this.address()]);

  protected async openPicture(): Promise<void> {
    // Opened first, inside the click: a window opened after an answer is blocked.
    const tab = window.open('', '_blank');
    this.opening.set(true);
    this.error.set(null);
    try {
      const { url } = await this.api.image(this.payment().id);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.href = url;
    } catch (e) {
      tab?.close();
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.opening.set(false);
    }
  }

  protected async cancel(): Promise<void> {
    this.cancelling.set(true);
    this.error.set(null);
    try {
      await this.api.cancel(this.payment().id, this.payment().version);
      this.changed.emit();
    } catch (e) {
      const error = toApiError(e);
      this.error.set(error.messageKey);
      // Answered while the page was open: show the answer.
      if (error.code === 'PAYMENT_REVIEWED') this.changed.emit();
    } finally {
      this.cancelling.set(false);
      this.confirming.set(false);
    }
  }
}
