import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnDestroy,
  output,
  signal,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import {
  type CouponQuote,
  type InstallmentOffer,
  normalizeReference,
  RECEIPT_SENDER_MAX,
  type StudentPayment,
  type TransferCheckout,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { FormState, minLength, required } from '../auth/form-helpers';
import { LxMoneyPipe } from '../commerce/price-text';
import { keptReferral } from '../referrals/kept-referral';
import { PaymentsApi } from './payments.api';
import { prepareReceipt } from './receipt-picture';

const reference: ValidatorFn = (c) =>
  !c.value || normalizeReference(String(c.value)) ? null : { code: 'INVALID_REFERENCE' };

/** Refusals that mean the page no longer shows what is true. */
const OUTDATED = new Set(['PRICE_CHANGED', 'BUNDLE_CHANGED', 'PAYMENT_PENDING']);

/**
 * Paying by transfer (M2.3) in the order it happens: where to send the money, then the receipt
 * and its numbers. The picture and what was typed stay after a refusal, to be sent again.
 */
@Component({
  selector: 'app-receipt-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, LxMoneyPipe, Alert, Button, FormField, Icon],
  host: { class: 'flex flex-col gap-5' },
  template: `
    <!-- 1: the money -->
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
      <div class="flex items-start gap-3">
        <span
          class="num flex size-7 flex-none items-center justify-center rounded-full bg-ink text-caption font-semibold text-on-ink"
          >1</span
        >
        <div class="flex flex-col gap-0.5">
          <h2 class="num m-0 text-heading font-semibold">
            {{ 'payments.step.send' | transloco: { amount: (amount() | lxMoney) } }}
          </h2>
          <p class="m-0 text-caption text-muted">{{ 'payments.step.sendHint' | transloco }}</p>
        </div>
      </div>
      <ul
        class="m-0 flex list-none flex-col gap-2 p-0"
        [attr.aria-label]="'payments.sendTo' | transloco"
      >
        @for (a of checkout().accounts; track a.id) {
          <li
            class="flex flex-wrap items-center gap-3 rounded-row p-3 ring-1 transition"
            [class]="a.id === account()?.id ? 'bg-row ring-fg/60' : 'ring-line hover:bg-row'"
          >
            <label class="flex min-w-52 flex-1 cursor-pointer items-center gap-3">
              <input
                type="radio"
                name="transfer-account"
                class="size-4 flex-none accent-ink"
                [value]="a.id"
                [checked]="a.id === account()?.id"
                (change)="chosenId.set(a.id)"
              />
              <span class="flex min-w-0 flex-col">
                <span class="text-tag text-muted"
                  >{{ 'payments.method.' + a.method | transloco }} ·
                  <bdi>{{ a.holderName }}</bdi></span
                >
                <span class="num text-heading font-semibold break-all"
                  ><bdi>{{ a.account }}</bdi></span
                >
              </span>
            </label>
            <button
              appButton
              type="button"
              variant="outline"
              size="sm"
              (click)="copy(a.id, a.account)"
            >
              <app-icon [name]="copied() === a.id ? 'check' : 'copy'" [size]="15" />{{
                (copied() === a.id ? 'payments.copied' : 'payments.copy') | transloco
              }}
            </button>
          </li>
        }
      </ul>
      <p class="m-0 text-caption text-muted">{{ 'payments.checkName' | transloco }}</p>
    </section>

    <!-- 2: the receipt -->
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
      <div class="flex items-start gap-3">
        <span
          class="num flex size-7 flex-none items-center justify-center rounded-full bg-ink text-caption font-semibold text-on-ink"
          >2</span
        >
        <div class="flex flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'payments.step.receipt' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'payments.step.receiptHint' | transloco }}</p>
        </div>
      </div>
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="flex flex-col gap-4"
        [class.lx-shake]="state.shake()"
        novalidate
      >
        @if (state.error(); as e) {
          <app-alert>{{ e.messageKey | transloco }}</app-alert>
        }
        <div class="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
          <div class="flex flex-col gap-1.5">
            <label
              class="relative flex h-60 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-row bg-row p-3 text-center text-caption text-muted transition hover:brightness-95 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
              [class]="pictureError() ? 'ring-2 ring-accent' : 'ring-1 ring-line'"
            >
              <input
                #file
                type="file"
                id="receipt-picture"
                class="sr-only"
                accept="image/*"
                [attr.aria-label]="'payments.picture' | transloco"
                [attr.aria-invalid]="!!pictureError()"
                (change)="choose(file.files?.[0]); file.value = ''"
              />
              @if (preview(); as url) {
                <img
                  [src]="url"
                  [alt]="'payments.picture' | transloco"
                  class="absolute inset-0 size-full object-contain"
                />
                <span
                  class="absolute inset-x-2 bottom-2 rounded-full bg-[#111212]/85 py-1.5 text-tag font-medium text-white"
                  >{{ 'payments.changePicture' | transloco }}</span
                >
              } @else if (preparing()) {
                {{ 'common.loading' | transloco }}
              } @else {
                <span class="flex size-10 items-center justify-center rounded-full bg-card text-fg">
                  <app-icon name="upload" [size]="18" />
                </span>
                <span class="font-medium text-fg">{{ 'payments.choosePicture' | transloco }}</span>
                {{ 'payments.pictureHint' | transloco }}
              }
            </label>
            @if (pictureError(); as e) {
              <span role="alert" class="text-caption text-accent-text">{{ e | transloco }}</span>
            }
          </div>
          <div class="flex flex-col gap-4">
            <app-field
              for="receipt-reference"
              [label]="'payments.reference' | transloco"
              [hint]="'payments.referenceHint' | transloco"
              [error]="state.field('reference')"
            >
              <input
                class="lx-input num"
                id="receipt-reference"
                formControlName="reference"
                dir="ltr"
                autocomplete="off"
                spellcheck="false"
                maxlength="60"
                [attr.aria-invalid]="!!state.field('reference')"
              />
            </app-field>
            <app-field
              for="receipt-sender"
              [label]="'payments.sender' | transloco"
              [hint]="'payments.senderHint' | transloco"
              [error]="state.field('sender')"
            >
              <input
                class="lx-input num"
                id="receipt-sender"
                formControlName="sender"
                dir="ltr"
                autocomplete="off"
                spellcheck="false"
                [maxlength]="senderMax"
                [attr.aria-invalid]="!!state.field('sender')"
              />
            </app-field>
          </div>
        </div>
        <button appButton type="submit" variant="accent" [block]="true" [loading]="state.busy()">
          {{ 'payments.submit' | transloco }}
        </button>
      </form>
    </section>
  `,
})
export class ReceiptForm implements OnDestroy {
  private readonly api = inject(PaymentsApi);

  readonly checkout = input.required<TransferCheckout>();
  /** The coupon the student applied (M8.1). */
  readonly quote = input<CouponQuote | null>(null);
  /** The parts chosen to pay in (M8.3), or null to pay at once. A plan already begun needs none. */
  readonly offer = input<InstallmentOffer | null>(null);
  readonly sent = output<StudentPayment>();
  /** The price or the bundle changed, or a receipt already waits: the page should ask again. */
  readonly outdated = output();

  /** What to send, after the coupon. */
  protected readonly amount = computed(
    () =>
      this.offer()?.amounts[0] ??
      this.quote()?.pricePiasters ??
      this.checkout().price?.pricePiasters ??
      0,
  );
  protected readonly senderMax = RECEIPT_SENDER_MAX;
  protected readonly form = inject(NonNullableFormBuilder).group({
    reference: ['', [required, reference]],
    sender: ['', [required, minLength(3)]],
  });
  protected readonly state = new FormState(this.form);

  protected readonly chosenId = signal<string | null>(null);
  /** The chosen account, or the first one. */
  protected readonly account = computed(() => {
    const { accounts } = this.checkout();
    return accounts.find((a) => a.id === this.chosenId()) ?? accounts.at(0);
  });
  protected readonly copied = signal<string | null>(null);

  private picture: Blob | null = null;
  protected readonly preview = signal<string | null>(null);
  protected readonly preparing = signal(false);
  protected readonly pictureError = signal<string | null>(null);

  ngOnDestroy(): void {
    this.forgetPreview();
  }

  protected async copy(id: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Not allowed here: the number is on screen to be copied by hand.
      return;
    }
    this.copied.set(id);
    setTimeout(() => {
      if (this.copied() === id) this.copied.set(null);
    }, 2000);
  }

  protected async choose(file: File | undefined): Promise<void> {
    if (!file) return;
    this.pictureError.set(null);
    this.preparing.set(true);
    const picture = await prepareReceipt(file);
    this.preparing.set(false);
    this.forgetPreview();
    this.picture = picture;
    if (picture) this.preview.set(URL.createObjectURL(picture));
    else this.pictureError.set('errors.PHOTO_INVALID');
  }

  protected async submit(): Promise<void> {
    if (!this.picture) this.pictureError.update((e) => e ?? 'payments.pictureNeeded');
    const [picture, account, checkout] = [this.picture, this.account(), this.checkout()];
    if (!picture || !account || !checkout.price) {
      this.form.markAllAsTouched();
      return;
    }
    const pricePiasters = this.amount();
    const coupon = this.quote()?.code ?? null;
    const [offer, next] = [this.offer(), checkout.plan?.next];
    const installment = next
      ? { no: next.no }
      : offer && { no: 1, count: offer.count, everyDays: offer.everyDays };
    let payment: StudentPayment | undefined;
    const ok = await this.state.submit(async () => {
      payment = await this.api.submit(checkout.teacher.slug, {
        target: checkout.target,
        bundleVersion: checkout.bundleVersion,
        accountId: account.id,
        pricePiasters,
        coupon,
        installment,
        gift: checkout.gift,
        referral: checkout.gift ? null : keptReferral(checkout.teacher.slug),
        ...this.form.getRawValue(),
        picture,
      });
    });
    if (ok && payment) this.sent.emit(payment);
    else if (OUTDATED.has(this.state.error()?.code ?? '')) {
      this.outdated.emit();
    }
  }

  private forgetPreview(): void {
    const url = this.preview();
    if (url) URL.revokeObjectURL(url);
    this.preview.set(null);
  }
}
