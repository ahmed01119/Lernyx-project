import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  type ReceiptDetail,
  RECEIPT_NOTE_MAX,
  REJECT_REASONS,
  type RejectReason,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FormState, required } from '../auth/form-helpers';
import { LxAccessPipe, LxMoneyPipe, LxPartPipe } from '../commerce/price-text';
import { PaymentChip } from '../payments/payment-chip';
import { ReceiptsApi } from './receipts.api';

/** Refusals that read differently to the reviewer than to a student. */
const REVIEWER_MESSAGES = new Set([
  'STUDENT_BANNED',
  'PLAN_LIMIT_REACHED',
  'PAYMENT_ADDS_NOTHING',
  'RECEIPT_REFERENCE_USED',
]);

/**
 * One receipt to review (M2.3): its picture beside what the student wrote, look-alikes, and the
 * answer. Only the reviewer can tell whether the money arrived, so the page says to check first.
 */
@Component({
  selector: 'app-receipt-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    LxAccessPipe,
    LxPartPipe,
    Alert,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
    PaymentChip,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink=".."
        [relativeTo]="route"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'receipts.title' | transloco
        }}
      </a>

      @if (receipt(); as r) {
        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <!-- The picture: a click makes it twice as large, to read small numbers. -->
          <section class="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card">
            <div class="max-h-[72vh] overflow-auto rounded-row bg-row">
              <button
                type="button"
                class="block w-full border-0 bg-transparent p-0"
                [class]="zoomed() ? 'cursor-zoom-out' : 'cursor-zoom-in'"
                [attr.aria-label]="(zoomed() ? 'receipts.zoomOut' : 'receipts.zoomIn') | transloco"
                [attr.aria-pressed]="zoomed()"
                (click)="zoomed.set(!zoomed())"
              >
                <img
                  [src]="r.imageUrl"
                  [alt]="'payments.picture' | transloco"
                  class="mx-auto block"
                  [class]="zoomed() ? 'w-[200%] max-w-none' : 'max-h-[70vh] max-w-full'"
                />
              </button>
            </div>
            <a
              [href]="r.imageUrl"
              target="_blank"
              rel="noopener"
              class="flex items-center gap-1.5 self-center text-caption text-muted no-underline hover:text-fg"
            >
              <app-icon name="external-link" [size]="14" />{{ 'receipts.openPicture' | transloco }}
            </a>
          </section>

          <div class="flex flex-col gap-4">
            <section class="flex flex-col gap-5 rounded-card bg-card p-5 shadow-card sm:p-6">
              <div class="flex items-start justify-between gap-3">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <span class="text-caption text-muted">{{ 'receipts.shouldBe' | transloco }}</span>
                  <strong class="num text-title font-semibold">{{
                    r.pricePiasters | lxMoney
                  }}</strong>
                  @if (r.installment; as part) {
                    <span class="num text-caption">{{ part | lxPart }}</span>
                  }
                  @if (r.coupon; as c) {
                    <span class="num text-caption">{{
                      'receipts.coupon'
                        | transloco
                          : {
                              code: c.code,
                              discount: (c.discountPiasters | lxMoney),
                              full: (r.pricePiasters + c.discountPiasters | lxMoney),
                            }
                    }}</span>
                  }
                  <span class="text-caption"
                    ><bdi>{{ r.target.title }}</bdi></span
                  >
                </div>
                <app-payment-chip [state]="r.state" />
              </div>

              <dl class="m-0 grid grid-cols-1 gap-x-4 gap-y-3 text-caption sm:grid-cols-2">
                <div class="flex flex-col">
                  <dt class="text-muted">
                    {{ (r.gift ? 'gifts.payer' : 'receipts.student') | transloco }}
                  </dt>
                  <dd class="m-0 font-medium">
                    <bdi>{{ r.student.fullName }}</bdi>
                    <span class="num block font-normal text-muted"
                      ><bdi>{{ r.student.phone ?? r.student.email }}</bdi></span
                    >
                  </dd>
                </div>
                <div class="flex flex-col">
                  <dt class="text-muted">{{ 'payments.reference' | transloco }}</dt>
                  <dd class="num m-0 text-body font-semibold break-all">
                    <bdi>{{ r.reference }}</bdi>
                  </dd>
                </div>
                <div class="flex flex-col">
                  <dt class="text-muted">{{ 'receipts.from' | transloco }}</dt>
                  <dd class="num m-0 font-medium break-all">
                    <bdi>{{ r.sender }}</bdi>
                  </dd>
                </div>
                <div class="flex flex-col">
                  <dt class="text-muted">
                    {{ 'receipts.to' | transloco }}
                    {{ 'payments.method.' + r.method | transloco }}
                  </dt>
                  <dd class="num m-0 font-medium break-all">
                    <bdi>{{ r.paidTo }}</bdi>
                  </dd>
                </div>
                <div class="flex flex-col">
                  <dt class="text-muted">{{ 'payments.sentAt' | transloco }}</dt>
                  <dd class="num m-0 font-medium">{{ r.createdAt | lxDate: moment }}</dd>
                </div>
                <div class="flex flex-col">
                  <dt class="text-muted">
                    {{ (r.gift ? 'gifts.gives' : 'receipts.gives') | transloco }}
                  </dt>
                  <dd class="num m-0 font-medium">
                    {{ r.access | lxAccess: (r.gift ? 'CODE' : 'RECEIPT') }}
                    @if (r.installment) {
                      <span class="block font-normal text-muted">{{
                        'installments.team.opensByPart' | transloco
                      }}</span>
                    }
                    @if (r.held && r.state === 'PENDING') {
                      <span class="block font-normal text-muted">
                        @if (r.held.endsOn) {
                          {{
                            'receipts.holdsUntil'
                              | transloco: { date: (r.held.endsOn | lxDate: day) }
                          }}
                        } @else {
                          {{ 'receipts.holdsForever' | transloco }}
                        }
                      </span>
                    }
                  </dd>
                </div>
              </dl>
              @if (r.items.length) {
                <!-- What was in the bundle when it was paid for (M8.2) -->
                <div class="flex flex-col gap-2 border-t border-line pt-4">
                  <h2 class="m-0 text-body font-semibold">
                    {{ 'receipts.bundleItems' | transloco }}
                  </h2>
                  <ul class="m-0 flex list-none flex-col gap-2 p-0 text-caption">
                    @for (i of r.items; track i.id) {
                      <li class="flex items-start gap-2">
                        <app-icon
                          [name]="i.kind === 'COURSE' ? 'layers' : 'book'"
                          [size]="15"
                          class="mt-0.5 flex-none text-muted"
                        />
                        <span class="flex min-w-0 flex-col">
                          <bdi class="font-medium break-words">{{ i.title }}</bdi>
                          @if (i.held && r.state === 'PENDING') {
                            <span class="num text-muted">
                              @if (i.held.endsOn) {
                                {{
                                  'receipts.itemHeldUntil'
                                    | transloco: { date: (i.held.endsOn | lxDate: day) }
                                }}
                              } @else {
                                {{ 'receipts.holdsForever' | transloco }}
                              }
                            </span>
                          }
                        </span>
                      </li>
                    }
                  </ul>
                </div>
              }
            </section>

            @if (r.gift && r.state === 'PENDING') {
              <app-alert tone="info">{{ 'gifts.reviewHint' | transloco }}</app-alert>
            }
            @if (r.coupon?.issue; as issue) {
              <app-alert tone="info">{{ 'receipts.couponIssue.' + issue | transloco }}</app-alert>
            }

            @if (r.matches.length) {
              <!-- Look-alikes: a warning, never a verdict. -->
              <section
                class="flex flex-col gap-3 rounded-card bg-accent-soft p-5"
                [class.opacity-70]="r.state !== 'PENDING'"
              >
                <h2 class="m-0 flex items-center gap-2 text-body font-semibold text-accent-text">
                  <app-icon name="alert" [size]="17" />{{ 'receipts.matches' | transloco }}
                </h2>
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (m of r.matches; track m.id) {
                    <li>
                      <a
                        [routerLink]="['..', m.id]"
                        [relativeTo]="route"
                        class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-row bg-card px-3.5 py-2.5 text-caption text-fg no-underline hover:brightness-95"
                      >
                        <span class="flex min-w-40 flex-1 flex-col">
                          <strong class="font-semibold">{{
                            'receipts.why.' + m.why | transloco
                          }}</strong>
                          <span class="num text-muted"
                            ><bdi>{{ m.student.fullName }}</bdi> ·
                            {{ m.createdAt | lxDate: moment }}</span
                          >
                        </span>
                        <app-payment-chip [state]="m.state" />
                      </a>
                    </li>
                  }
                </ul>
              </section>
            }

            @if (r.state === 'PENDING') {
              @if (canAnswer) {
                <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
                  @if (error(); as e) {
                    <app-alert>{{ e | transloco }}</app-alert>
                  }
                  @if (!rejecting()) {
                    <p class="m-0 text-caption text-muted">
                      {{ 'receipts.checkFirst' | transloco }}
                    </p>
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        class="flex-1"
                        [loading]="approving()"
                        (click)="approve(r)"
                      >
                        <app-icon name="check" [size]="18" />{{
                          (r.gift ? 'gifts.approve' : 'receipts.approve') | transloco
                        }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        [disabled]="approving()"
                        (click)="rejecting.set(true)"
                      >
                        {{ 'receipts.reject' | transloco }}
                      </button>
                    </div>
                  } @else {
                    <form
                      [formGroup]="form"
                      (ngSubmit)="reject(r)"
                      class="flex flex-col gap-4"
                      [class.lx-shake]="state.shake()"
                      novalidate
                    >
                      @if (state.error(); as e) {
                        <app-alert>{{ e.messageKey | transloco }}</app-alert>
                      }
                      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
                        <legend class="mb-2 p-0 text-body font-semibold">
                          {{ 'receipts.whyReject' | transloco }}
                        </legend>
                        @for (reason of reasons; track reason) {
                          <label
                            class="flex cursor-pointer items-center gap-2.5 rounded-row bg-row px-3.5 py-2.5 text-body"
                          >
                            <input
                              type="radio"
                              class="size-4 accent-ink"
                              formControlName="reason"
                              [value]="reason"
                            />
                            {{ 'payments.reason.' + reason | transloco }}
                          </label>
                        }
                        @if (state.field('reason'); as code) {
                          <span role="alert" class="text-caption text-accent-text">{{
                            'receipts.chooseReason' | transloco
                          }}</span>
                        }
                      </fieldset>
                      <app-field
                        for="reject-note"
                        [label]="'receipts.note' | transloco"
                        [hint]="'receipts.noteHint' | transloco"
                        [optional]="form.controls.reason.value !== 'OTHER'"
                        [error]="state.field('note')"
                      >
                        <textarea
                          class="lx-input min-h-20 py-2.5"
                          id="reject-note"
                          rows="3"
                          formControlName="note"
                          [maxlength]="noteMax"
                          [attr.aria-invalid]="!!state.field('note')"
                        ></textarea>
                      </app-field>
                      <div class="flex flex-wrap gap-2">
                        <button appButton type="submit" variant="accent" [loading]="state.busy()">
                          {{ 'receipts.rejectConfirm' | transloco }}
                        </button>
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          (click)="rejecting.set(false)"
                        >
                          {{ 'common.cancel' | transloco }}
                        </button>
                      </div>
                    </form>
                  }
                </section>
              }
            } @else {
              <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card sm:p-6">
                @if (r.state !== 'CANCELLED') {
                  <p class="num m-0 text-caption text-muted">
                    {{
                      'receipts.answeredBy.' + r.state
                        | transloco
                          : { name: r.reviewedBy ?? '', date: (r.reviewedAt | lxDate: moment) }
                    }}
                  </p>
                } @else {
                  <p class="m-0 text-caption text-muted">{{ 'receipts.withdrawn' | transloco }}</p>
                }
                @if (r.rejectReason) {
                  <p class="m-0 text-body font-medium">
                    {{ 'payments.reason.' + r.rejectReason | transloco }}
                    @if (r.reviewNote) {
                      <span class="block font-normal whitespace-pre-line text-muted"
                        ><bdi>{{ r.reviewNote }}</bdi></span
                      >
                    }
                  </p>
                }
                @if (nextId(); as next) {
                  <a
                    appButton
                    variant="accent"
                    class="self-start"
                    [routerLink]="['..', next]"
                    [relativeTo]="route"
                    >{{ 'receipts.next' | transloco }}</a
                  >
                }
              </section>
            }
          </div>
        </div>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(receiptId())" />
        </section>
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      }
    </div>
  `,
})
export class ReceiptPage {
  private readonly api = inject(ReceiptsApi);
  protected readonly route = inject(ActivatedRoute);
  protected readonly canAnswer = inject(WorkspaceContext).can('commerce.receipt.approve');

  /** Route parameter. */
  readonly receiptId = input.required<string>();

  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly reasons = REJECT_REASONS;
  protected readonly noteMax = RECEIPT_NOTE_MAX;

  protected readonly receipt = signal<ReceiptDetail | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly zoomed = signal(false);
  protected readonly approving = signal(false);
  protected readonly rejecting = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The oldest receipt still waiting, offered after an answer. */
  protected readonly nextId = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    reason: ['' as RejectReason | '', required],
    note: [
      '',
      // "Another reason" says nothing by itself: the student needs the words.
      (c: { value: string; parent: { get(name: string): { value: unknown } | null } | null }) =>
        c.parent?.get('reason')?.value === 'OTHER' && !c.value.trim() ? { code: 'REQUIRED' } : null,
    ],
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    this.form.controls.reason.valueChanges.subscribe(() =>
      this.form.controls.note.updateValueAndValidity(),
    );
    effect(() => {
      const id = this.receiptId();
      untracked(() => void this.load(id));
    });
  }

  protected async load(id: string): Promise<void> {
    this.receipt.set(null);
    this.loadError.set(null);
    this.error.set(null);
    this.zoomed.set(false);
    this.rejecting.set(false);
    this.nextId.set(null);
    this.form.reset();
    try {
      const receipt = await this.api.detail(id);
      if (id === this.receiptId()) this.receipt.set(receipt);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async approve(r: ReceiptDetail): Promise<void> {
    this.approving.set(true);
    this.error.set(null);
    try {
      await this.answered(await this.api.approve(r.id, r.version));
    } catch (e) {
      const { code, messageKey } = toApiError(e);
      if (code === 'PAYMENT_REVIEWED') await this.reload(r.id);
      this.error.set(
        r.gift && code === 'PAYMENT_ADDS_NOTHING'
          ? 'gifts.pastItsDay'
          : REVIEWER_MESSAGES.has(code)
            ? `receipts.refused.${code}`
            : messageKey,
      );
    } finally {
      this.approving.set(false);
    }
  }

  protected async reject(r: ReceiptDetail): Promise<void> {
    const { reason, note } = this.form.getRawValue();
    let answer: ReceiptDetail | undefined;
    await this.state.submit(async () => {
      answer = await this.api.reject(r.id, {
        version: r.version,
        reason: reason as RejectReason,
        note: note.trim() || undefined,
      });
    });
    if (answer) await this.answered(answer);
    else if (this.state.error()?.code === 'PAYMENT_REVIEWED') await this.reload(r.id);
  }

  private async answered(receipt: ReceiptDetail): Promise<void> {
    this.receipt.set(receipt);
    this.rejecting.set(false);
    const waiting = await this.api.list('waiting').catch(() => []);
    if (receipt.id === this.receiptId()) this.nextId.set(waiting[0]?.id ?? null);
  }

  /** Someone answered it, or the student withdrew it, while the page was open. */
  private async reload(id: string): Promise<void> {
    const receipt = await this.api.detail(id).catch(() => null);
    if (receipt) this.receipt.set(receipt);
  }
}
