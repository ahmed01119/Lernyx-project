import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Location } from '@angular/common';
import {
  CENTER_PAYMENT_LIMITS,
  type BranchSummary,
  type CenterDue,
  type CenterPaymentMethod,
  type CenterReceipt,
  type StudentAccount,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO, CAIRO_DATE, CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BranchesApi } from './branches.api';
import { PaymentsApi } from './payments.api';
import { ReceiptPrinter, ReceiptSheet } from './receipt-print';
import { PoundsPipe } from './schedule-format';

/** Pounds typed at the desk, as piasters; null when it is not a positive amount. */
function piasters(text: string): number | null {
  const value = Number(text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

const cairoDay = (d: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO }).format(new Date(d));

/**
 * A student's statement at a center (M5.8, D129): what they owe month by month or session by
 * session, the money taken at the desk, receipts to print or void, and discounts.
 */
@Component({
  selector: 'app-student-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxDatePipe,
    PoundsPipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    ReceiptSheet,
  ],
  template: `
    @if (printer.receipt(); as r) {
      <app-receipt-sheet [printed]="r" />
    }
    <div class="flex flex-col gap-5">
      <button
        type="button"
        class="flex items-center gap-1.5 self-start text-caption text-muted"
        (click)="back()"
      >
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
          'pay.back' | transloco
        }}
      </button>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (account(); as a) {
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div class="flex flex-col gap-1">
            <h1 class="m-0 text-title font-semibold">
              <bdi>{{ a.student.fullName }}</bdi>
            </h1>
            <span class="num text-caption text-muted"
              >{{ 'cards.number' | transloco }} {{ a.student.number }} ·
              <bdi dir="ltr">{{ local(a.student.phone) }}</bdi></span
            >
          </div>
          <div class="flex flex-wrap gap-3" data-balance>
            <div class="flex flex-col rounded-card bg-card px-4 py-2.5 shadow-card">
              <span class="text-caption text-muted">{{ 'pay.owedLabel' | transloco }}</span>
              <strong
                class="num text-title font-semibold"
                [class.text-accent-text]="a.owedPiasters > 0"
                data-owed
                >{{ 'pay.pounds' | transloco: { amount: (a.owedPiasters | lxPounds) } }}</strong
              >
            </div>
            @if (a.creditPiasters) {
              <div class="flex flex-col rounded-card bg-card px-4 py-2.5 shadow-card">
                <span class="text-caption text-muted">{{ 'pay.creditLabel' | transloco }}</span>
                <strong class="num text-title font-semibold" data-credit>{{
                  'pay.pounds' | transloco: { amount: (a.creditPiasters | lxPounds) }
                }}</strong>
              </div>
            }
          </div>
        </div>

        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div class="flex flex-col gap-5">
            @if (canCollect()) {
              <section
                class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
                data-collect
              >
                <h2 class="m-0 text-heading font-semibold">{{ 'pay.collect' | transloco }}</h2>
                <div class="grid gap-2 sm:grid-cols-[1fr_1fr_1fr]">
                  <label class="flex flex-col gap-1 text-caption">
                    {{ 'pay.amount' | transloco }}
                    <input
                      class="lx-input num"
                      inputmode="decimal"
                      [value]="amount()"
                      (input)="amount.set($any($event.target).value)"
                      data-amount
                    />
                  </label>
                  <label class="flex flex-col gap-1 text-caption">
                    {{ 'pay.methodLabel' | transloco }}
                    <select
                      class="lx-input"
                      (change)="method.set($any($event.target).value)"
                      data-method
                    >
                      @for (m of methods; track m) {
                        <option [value]="m" [selected]="m === method()">
                          {{ 'pay.method.' + m | transloco }}
                        </option>
                      }
                    </select>
                  </label>
                  @if (branches().length > 1) {
                    <label class="flex flex-col gap-1 text-caption">
                      {{ 'groups.form.branch' | transloco }}
                      <select class="lx-input" (change)="branchId.set($any($event.target).value)">
                        @for (b of branches(); track b.id) {
                          <option [value]="b.id" [selected]="b.id === branchId()">
                            {{ b.name }}
                          </option>
                        }
                      </select>
                    </label>
                  }
                </div>
                <input
                  class="lx-input"
                  [attr.maxlength]="noteMax"
                  [placeholder]="'pay.note' | transloco"
                  [attr.aria-label]="'pay.note' | transloco"
                  [value]="note()"
                  (input)="note.set($any($event.target).value)"
                />
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    appButton
                    type="button"
                    variant="accent"
                    size="sm"
                    [loading]="busy() === 'collect'"
                    (click)="collect(a)"
                    data-collect-save
                  >
                    <app-icon name="wallet" [size]="15" />{{ 'pay.collectSave' | transloco }}
                  </button>
                  <span class="text-caption text-muted">{{ 'pay.collectNote' | transloco }}</span>
                </div>
                @if (lastReceipt(); as r) {
                  <p
                    class="m-0 flex flex-wrap items-center justify-between gap-2 rounded-row bg-row px-3.5 py-2.5 text-caption"
                    role="status"
                    data-collected
                  >
                    <span class="num font-medium">{{
                      'pay.collected'
                        | transloco: { number: r.number, amount: (r.amountPiasters | lxPounds) }
                    }}</span>
                    <button appButton type="button" variant="outline" size="sm" (click)="print(r)">
                      <app-icon name="printer" [size]="15" />{{ 'pay.print' | transloco }}
                    </button>
                  </p>
                }
              </section>
            }

            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">{{ 'pay.dues' | transloco }}</h2>
              @if (a.dues.length) {
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  @for (d of duesNewest(); track d.id) {
                    <li
                      class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-2.5"
                      [attr.data-due]="d.status"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span class="num font-medium">{{ period(d) }}</span>
                          <bdi class="truncate text-caption text-muted">{{ d.group.name }}</bdi>
                        </span>
                        <span class="num flex flex-col items-end gap-0.5 text-caption">
                          <span class="font-medium">{{
                            'pay.pounds'
                              | transloco
                                : { amount: (d.amountPiasters - d.discountPiasters | lxPounds) }
                          }}</span>
                          @if (d.status === 'PART') {
                            <span class="text-accent-text">{{
                              'pay.left' | transloco: { amount: (d.leftPiasters | lxPounds) }
                            }}</span>
                          }
                        </span>
                        <span
                          class="rounded-full px-2 py-0.5 text-tag font-medium"
                          [class]="tone(d)"
                          >{{ 'pay.status.' + d.status | transloco }}</span
                        >
                        @if (canAdjust() && editing() !== d.id) {
                          <button
                            appButton
                            type="button"
                            size="sm"
                            variant="ghost"
                            data-discount
                            (click)="openDiscount(d)"
                          >
                            {{ 'pay.discount' | transloco }}
                          </button>
                        }
                      </div>
                      @if (d.discountPiasters) {
                        <span class="num text-caption text-muted">
                          {{
                            'pay.discounted'
                              | transloco: { amount: (d.discountPiasters | lxPounds) }
                          }}
                          · <bdi>{{ d.discountReason }}</bdi>
                        </span>
                      }
                      @if (editing() === d.id) {
                        <div class="flex flex-col gap-2" data-discount-form>
                          <div class="grid gap-2 sm:grid-cols-[8rem_1fr]">
                            <input
                              class="lx-input num"
                              inputmode="decimal"
                              [attr.aria-label]="'pay.discountAmount' | transloco"
                              [value]="discountAmount()"
                              (input)="discountAmount.set($any($event.target).value)"
                              data-discount-amount
                            />
                            <input
                              class="lx-input"
                              [attr.maxlength]="reasonMax"
                              [placeholder]="'pay.reason' | transloco"
                              [attr.aria-label]="'pay.reason' | transloco"
                              [value]="reason()"
                              (input)="reason.set($any($event.target).value)"
                              data-discount-reason
                            />
                          </div>
                          <div class="flex flex-wrap gap-2">
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="accent"
                              [loading]="busy() === 'discount'"
                              (click)="saveDiscount(d)"
                              data-discount-save
                            >
                              {{ 'pay.discountSave' | transloco }}
                            </button>
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="outline"
                              (click)="waive(d)"
                            >
                              {{ 'pay.waive' | transloco }}
                            </button>
                            @if (d.discountPiasters) {
                              <button
                                appButton
                                type="button"
                                size="sm"
                                variant="ghost"
                                (click)="clearDiscount(d)"
                              >
                                {{ 'pay.discountClear' | transloco }}
                              </button>
                            }
                            <button
                              appButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              (click)="editing.set(null)"
                            >
                              {{ 'common.cancel' | transloco }}
                            </button>
                          </div>
                        </div>
                      }
                    </li>
                  }
                </ul>
              } @else {
                <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
                  {{ 'pay.noDues' | transloco }}
                </p>
              }
            </section>
          </div>

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-receipts>
            <h2 class="m-0 text-heading font-semibold">{{ 'pay.receipts' | transloco }}</h2>
            @if (a.receipts.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (r of a.receipts; track r.id) {
                  <li
                    class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-2.5"
                    [class.opacity-70]="r.voided"
                    [attr.data-receipt]="r.number"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span class="num font-medium" [class.line-through]="r.voided">{{
                          'pay.receiptLine'
                            | transloco: { number: r.number, amount: (r.amountPiasters | lxPounds) }
                        }}</span>
                        <span class="num text-caption text-muted"
                          >{{ r.at | lxDate: dateTime }} ·
                          {{ 'pay.method.' + r.method | transloco }} · <bdi>{{ r.by }}</bdi>
                          @if (r.branch) {
                            · <bdi>{{ r.branch }}</bdi>
                          }
                        </span>
                      </span>
                      @if (r.voided) {
                        <span class="rounded-full bg-track px-2 py-0.5 text-tag font-medium">{{
                          'pay.voidedTag' | transloco
                        }}</span>
                      } @else {
                        <button
                          appButton
                          type="button"
                          size="sm"
                          variant="ghost"
                          [attr.aria-label]="'pay.print' | transloco"
                          (click)="print(r)"
                        >
                          <app-icon name="printer" [size]="15" />
                        </button>
                        @if (mayVoid(r) && voiding() !== r.id) {
                          <button
                            appButton
                            type="button"
                            size="sm"
                            variant="ghost"
                            data-void
                            (click)="openVoid(r)"
                          >
                            {{ 'pay.void' | transloco }}
                          </button>
                        }
                      }
                    </div>
                    @if (r.note) {
                      <bdi class="text-caption text-muted">{{ r.note }}</bdi>
                    }
                    @if (r.voided; as v) {
                      <span class="text-caption text-muted">
                        {{ 'pay.voidedBy' | transloco: { name: v.by } }} · <bdi>{{ v.reason }}</bdi>
                      </span>
                    }
                    @if (voiding() === r.id) {
                      <div class="flex flex-col gap-2" data-void-form>
                        <input
                          class="lx-input"
                          [attr.maxlength]="reasonMax"
                          [placeholder]="'pay.voidReason' | transloco"
                          [attr.aria-label]="'pay.voidReason' | transloco"
                          [value]="reason()"
                          (input)="reason.set($any($event.target).value)"
                          data-void-reason
                        />
                        <div class="flex flex-wrap gap-2">
                          <button
                            appButton
                            type="button"
                            size="sm"
                            variant="accent"
                            [loading]="busy() === 'void'"
                            (click)="voidReceipt(r)"
                            data-void-save
                          >
                            {{ 'pay.voidSave' | transloco }}
                          </button>
                          <button
                            appButton
                            type="button"
                            size="sm"
                            variant="ghost"
                            (click)="voiding.set(null)"
                          >
                            {{ 'common.cancel' | transloco }}
                          </button>
                        </div>
                      </div>
                    }
                  </li>
                }
              </ul>
            } @else {
              <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
                {{ 'pay.noReceipts' | transloco }}
              </p>
            }
          </section>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class StudentAccountPage {
  private readonly api = inject(PaymentsApi);
  private readonly branchesApi = inject(BranchesApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly language = inject(LanguageService);
  private readonly location = inject(Location);
  protected readonly printer = inject(ReceiptPrinter);

  readonly studentId = input.required<string>();

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly methods: readonly CenterPaymentMethod[] = ['CASH', 'TRANSFER'];
  protected readonly noteMax = CENTER_PAYMENT_LIMITS.noteMax;
  protected readonly reasonMax = CENTER_PAYMENT_LIMITS.reasonMax;

  protected readonly account = signal<StudentAccount | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<'collect' | 'void' | 'discount' | null>(null);
  protected readonly branches = signal<BranchSummary[]>([]);
  protected readonly amount = signal('');
  protected readonly method = signal<CenterPaymentMethod>('CASH');
  protected readonly branchId = signal('');
  protected readonly note = signal('');
  protected readonly lastReceipt = signal<CenterReceipt | null>(null);
  /** The due whose discount, or the receipt whose void, is being typed. */
  protected readonly editing = signal<string | null>(null);
  protected readonly voiding = signal<string | null>(null);
  protected readonly discountAmount = signal('');
  protected readonly reason = signal('');

  protected readonly canCollect = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.payment.collect');
  });
  protected readonly canAdjust = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.payment.adjust');
  });
  /** The latest first on screen; payment still goes to the oldest. */
  protected readonly duesNewest = computed(() => [...(this.account()?.dues ?? [])].reverse());

  constructor() {
    queueMicrotask(() => void this.load());
    void this.branchesApi
      .list()
      .then((b) => {
        const open = b.branches.filter((x) => !x.archivedAt);
        this.branches.set(open);
        this.branchId.set(open[0]?.id ?? '');
      })
      .catch(() => undefined);
  }

  protected async load(): Promise<void> {
    this.failed.set(null);
    try {
      this.show(await this.api.account(this.studentId()));
    } catch (e) {
      const error = toApiError(e);
      this.failed.set(error.status === 404 ? 'pay.notFound' : error.messageKey);
    }
  }

  /** 01xxxxxxxxx, as the desk reads it. */
  protected local(phone: string): string {
    return phone.replace(/^\+20/, '0');
  }

  protected back(): void {
    this.location.back();
  }

  protected period(d: CenterDue): string {
    if (d.month) {
      return this.language.formatDate(`${d.month}-15T12:00:00Z`, {
        month: 'long',
        year: 'numeric',
        timeZone: CAIRO,
      });
    }
    return d.sessionAt ? this.language.formatDate(d.sessionAt, CAIRO_DATE) : '';
  }

  protected tone(d: CenterDue): string {
    switch (d.status) {
      case 'PAID':
        return 'bg-positive-soft text-positive';
      case 'PART':
      case 'OPEN':
        return 'bg-accent-soft text-accent-text';
      default:
        return 'bg-track text-muted';
    }
  }

  /** The desk voids its own receipt the day it wrote it; the rest needs adjust (the API checks). */
  protected mayVoid(r: CenterReceipt): boolean {
    return this.canAdjust() || (this.canCollect() && cairoDay(r.at) === cairoDay(new Date()));
  }

  protected async collect(a: StudentAccount): Promise<void> {
    const value = piasters(this.amount());
    if (!value) {
      this.error.set('pay.amountRequired');
      return;
    }
    await this.run('collect', async () => {
      const result = await this.api.collect(a.student.id, {
        amountPiasters: value,
        method: this.method(),
        branchId: this.branchId() || null,
        note: this.note().trim() || null,
      });
      this.show(result.account);
      this.lastReceipt.set(result.receipt);
      this.note.set('');
    });
  }

  protected openDiscount(d: CenterDue): void {
    this.voiding.set(null);
    this.discountAmount.set(d.discountPiasters ? String(d.discountPiasters / 100) : '');
    this.reason.set(d.discountReason ?? '');
    this.editing.set(d.id);
  }

  protected saveDiscount(d: CenterDue): Promise<void> {
    const value = piasters(this.discountAmount());
    if (!value) {
      this.error.set('pay.amountRequired');
      return Promise.resolve();
    }
    return this.discount(d, value);
  }

  protected waive(d: CenterDue): Promise<void> {
    return this.discount(d, d.amountPiasters);
  }

  protected clearDiscount(d: CenterDue): Promise<void> {
    return this.discount(d, 0);
  }

  protected openVoid(r: CenterReceipt): void {
    this.editing.set(null);
    this.reason.set('');
    this.voiding.set(r.id);
  }

  protected voidReceipt(r: CenterReceipt): Promise<void> {
    if (!this.reason().trim()) {
      this.error.set('pay.reasonRequired');
      return Promise.resolve();
    }
    return this.run('void', async () => {
      this.show(await this.api.voidReceipt(r.id, this.reason().trim()));
      if (this.lastReceipt()?.id === r.id) this.lastReceipt.set(null);
    });
  }

  protected async print(r: CenterReceipt): Promise<void> {
    try {
      await this.printer.print(await this.api.printed(r.id));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    }
  }

  private discount(d: CenterDue, value: number): Promise<void> {
    if (value && !this.reason().trim()) {
      this.error.set('pay.reasonRequired');
      return Promise.resolve();
    }
    return this.run('discount', async () => {
      this.show(
        await this.api.discount(d.id, {
          amountPiasters: value,
          reason: value ? this.reason().trim() : null,
        }),
      );
    });
  }

  private show(a: StudentAccount): void {
    this.account.set(a);
    this.editing.set(null);
    this.voiding.set(null);
    // The desk takes what is owed unless it types another amount.
    this.amount.set(a.owedPiasters ? String(a.owedPiasters / 100) : '');
  }

  private async run(what: 'collect' | 'void' | 'discount', call: () => Promise<void>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await call();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
