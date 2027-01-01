import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import {
  PAYMENT_METHODS,
  PLAN_PERIODS,
  type AdminWorkspaceBilling,
  type PlanPeriod,
  type PlanAudience,
  type PlanSummary,
  type SubscriptionState,
  type SubscriptionSummary,
  type UsageItem,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi } from './admin.api';

type PaymentMethod = (typeof PAYMENT_METHODS)[number];
type RowState = 'CURRENT' | 'NEXT' | 'SCHEDULED' | 'REPLACED' | 'ENDED' | 'CANCELED';

const STATE_TONE: Record<SubscriptionState, string> = {
  TRIAL: 'bg-row text-fg',
  ACTIVE: 'bg-positive-soft text-fg',
  GRACE: 'bg-accent-soft text-accent-text',
  EXPIRED: 'bg-ink text-on-ink',
  NONE: 'bg-row text-muted',
};

const REFERENCE_MAX = 100;
const NOTES_MAX = 500;

/** yyyy-mm-dd of a local date, the value an `<input type="date">` holds. */
function dayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * A workspace's subscription for the Super Admin (A3): the plan in force and the next one,
 * usage against the plan's limits, every subscription with its payment, and the form that
 * records a teacher's transfer (D28). Money is kept in piasters and shown in pounds.
 */
@Component({
  selector: 'app-workspace-billing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Alert,
    Autofocus,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    @if (failed()) {
      <section class="rounded-card bg-card shadow-card">
        <app-error-state (retry)="load()" />
      </section>
    } @else if (billing(); as b) {
      <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div class="flex flex-col gap-5">
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'admin.billing.title' | transloco }}
              </h2>
              <span
                class="inline-flex items-center rounded-full px-2.5 py-1 text-tag font-medium"
                [class]="tone(b.state)"
                >{{ 'admin.billing.state.' + b.state | transloco }}</span
              >
            </div>

            @if (done(); as added) {
              <app-alert tone="success">{{
                'admin.billing.done'
                  | transloco
                    : {
                        plan: planName(added),
                        from: (added.startsAt | lxDate),
                        to: (added.endsAt | lxDate),
                      }
              }}</app-alert>
            }

            @if (b.current; as c) {
              <div class="flex flex-col gap-1">
                <span class="text-body font-semibold">
                  <bdi>{{ planName(c) }}</bdi>
                  @if (c.periodMonths) {
                    <span class="font-normal text-muted">
                      · {{ c.periodMonths | lxCount: 'admin.billing.months' }}</span
                    >
                  }
                </span>
                <span class="num text-caption text-muted">
                  {{
                    'admin.billing.range'
                      | transloco: { from: (c.startsAt | lxDate), to: (c.endsAt | lxDate) }
                  }}
                </span>
                @if (b.state === 'GRACE') {
                  <span class="num text-caption text-accent-text">
                    {{ 'admin.billing.graceUntil' | transloco: { date: (c.graceEndsAt | lxDate) } }}
                  </span>
                }
              </div>
            } @else {
              <p class="m-0 text-body text-muted">{{ 'admin.billing.noCurrent' | transloco }}</p>
            }

            @if (b.next; as n) {
              <p class="num m-0 rounded-row bg-row px-3.5 py-2.5 text-caption">
                {{
                  'admin.billing.next'
                    | transloco: { plan: planName(n), from: (n.startsAt | lxDate) }
                }}
              </p>
            }

            @if (!formOpen()) {
              @if (paidPlans().length) {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  class="self-start"
                  (click)="openForm()"
                >
                  <app-icon name="plus" [size]="17" />{{ 'admin.billing.record' | transloco }}
                </button>
              } @else if (plans()) {
                <p class="m-0 text-caption text-muted">{{ 'admin.billing.noPlans' | transloco }}</p>
              }
            } @else {
              <form
                class="flex flex-col gap-4 border-t border-line pt-4"
                (submit)="$event.preventDefault(); submit()"
                novalidate
              >
                <p class="m-0 text-body font-medium">{{ 'admin.billing.record' | transloco }}</p>
                <div class="grid gap-4 sm:grid-cols-2">
                  <app-field for="pay-plan" [label]="'admin.billing.form.plan' | transloco">
                    <select
                      #planBox
                      appAutofocus
                      id="pay-plan"
                      class="lx-input"
                      [value]="planId()"
                      (change)="pickPlan(planBox.value)"
                    >
                      @for (plan of paidPlans(); track plan.id) {
                        <option [value]="plan.id" [selected]="plan.id === planId()">
                          {{ planLabel(plan) }}
                        </option>
                      }
                    </select>
                  </app-field>

                  <app-field for="pay-period" [label]="'admin.billing.form.period' | transloco">
                    <select
                      #periodBox
                      id="pay-period"
                      class="lx-input"
                      (change)="pickPeriod(+periodBox.value)"
                    >
                      @for (period of periods(); track period) {
                        <option [value]="period" [selected]="period === periodMonths()">
                          {{ period | lxCount: 'admin.billing.months' }}
                        </option>
                      }
                    </select>
                  </app-field>

                  <app-field
                    for="pay-amount"
                    [label]="'admin.billing.form.amount' | transloco"
                    [hint]="
                      listPrice() === undefined
                        ? ''
                        : ('admin.billing.form.listPrice'
                          | transloco
                            : {
                                amount:
                                  ('admin.billing.egp'
                                  | transloco: { amount: pounds(listPrice()!) }),
                              })
                    "
                    [error]="amountInvalid() ? 'INVALID' : null"
                  >
                    <input
                      #amountBox
                      id="pay-amount"
                      class="lx-input num"
                      type="number"
                      inputmode="decimal"
                      min="0"
                      step="0.01"
                      dir="ltr"
                      [value]="amount()"
                      (input)="amount.set(amountBox.value)"
                      [attr.aria-invalid]="amountInvalid() || null"
                    />
                  </app-field>

                  <app-field for="pay-method" [label]="'admin.billing.form.method' | transloco">
                    <select
                      #methodBox
                      id="pay-method"
                      class="lx-input"
                      (change)="method.set($any(methodBox.value))"
                    >
                      @for (m of methods; track m) {
                        <option [value]="m" [selected]="m === method()">
                          {{ 'admin.billing.method.' + m | transloco }}
                        </option>
                      }
                    </select>
                  </app-field>

                  <app-field for="pay-date" [label]="'admin.billing.form.paidAt' | transloco">
                    <input
                      #dateBox
                      id="pay-date"
                      class="lx-input num"
                      type="date"
                      dir="ltr"
                      [max]="today"
                      [value]="paidOn()"
                      (input)="paidOn.set(dateBox.value)"
                    />
                  </app-field>

                  <app-field
                    for="pay-reference"
                    [label]="'admin.billing.form.reference' | transloco"
                    [hint]="'admin.billing.form.referenceHint' | transloco"
                    [optional]="true"
                  >
                    <input
                      #referenceBox
                      id="pay-reference"
                      class="lx-input num"
                      [attr.maxlength]="referenceMax"
                      dir="auto"
                      [value]="reference()"
                      (input)="reference.set(referenceBox.value)"
                    />
                  </app-field>
                </div>

                <app-field
                  for="pay-notes"
                  [label]="'admin.billing.form.notes' | transloco"
                  [optional]="true"
                >
                  <textarea
                    #notesBox
                    id="pay-notes"
                    class="lx-input"
                    rows="2"
                    [attr.maxlength]="notesMax"
                    [value]="notes()"
                    (input)="notes.set(notesBox.value)"
                  ></textarea>
                </app-field>

                <p class="m-0 text-caption text-muted">
                  {{ 'admin.billing.form.rule' | transloco }}
                </p>

                @if (error(); as key) {
                  <app-alert>{{ key | transloco }}</app-alert>
                }

                <div class="flex flex-wrap gap-2">
                  <button
                    appButton
                    type="submit"
                    variant="accent"
                    size="sm"
                    [loading]="busy()"
                    [disabled]="!canSubmit()"
                  >
                    {{ 'admin.billing.form.submit' | transloco }}
                  </button>
                  <button appButton type="button" variant="ghost" size="sm" (click)="closeForm()">
                    {{ 'common.cancel' | transloco }}
                  </button>
                </div>
              </form>
            }
          </section>

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">
              {{ 'admin.billing.history' | transloco }}
            </h2>
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              @for (s of b.history; track s.id) {
                <li class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-body font-medium">
                      <bdi>{{ planName(s) }}</bdi>
                      @if (s.periodMonths) {
                        <span class="font-normal text-muted">
                          · {{ s.periodMonths | lxCount: 'admin.billing.months' }}</span
                        >
                      }
                    </span>
                    <span class="text-tag text-muted">{{
                      'admin.billing.row.' + rowState(s, b) | transloco
                    }}</span>
                  </div>
                  <span
                    class="num text-caption text-muted"
                    [class.line-through]="rowState(s, b) === 'CANCELED'"
                  >
                    {{
                      'admin.billing.range'
                        | transloco: { from: (s.startsAt | lxDate), to: (s.endsAt | lxDate) }
                    }}
                  </span>
                  @for (p of paymentsOf(s.id, b); track p.id) {
                    <span class="num text-caption">
                      {{ 'admin.billing.egp' | transloco: { amount: pounds(p.amountPiasters) } }}
                      · {{ 'admin.billing.method.' + p.method | transloco }} ·
                      {{ p.paidAt | lxDate }}
                      @if (p.reference) {
                        · <bdi dir="ltr">{{ p.reference }}</bdi>
                      }
                    </span>
                    @if (p.notes) {
                      <span class="text-caption whitespace-pre-line text-muted"
                        ><bdi>{{ p.notes }}</bdi></span
                      >
                    }
                  }
                </li>
              } @empty {
                <li class="text-body text-muted">{{ 'admin.billing.noHistory' | transloco }}</li>
              }
            </ul>
          </section>
        </div>

        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'admin.billing.usage' | transloco }}</h2>
          @for (row of usageRows(b); track row.key) {
            <div class="flex flex-col gap-1.5">
              <div class="flex items-baseline justify-between gap-3">
                <span class="text-caption text-muted">{{
                  'admin.billing.usageOf.' + row.key | transloco
                }}</span>
                <span class="num text-body font-semibold">
                  {{ row.item.used | lxNumber }}
                  <span class="font-normal text-muted">/ {{ row.item.limit | lxNumber }}</span>
                </span>
              </div>
              <span class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
                <span
                  class="block h-full rounded-full"
                  [class]="row.item.level === 'OK' ? 'bg-ink' : 'bg-accent'"
                  [style.width.%]="percent(row.item)"
                ></span>
              </span>
              @if (row.item.level !== 'OK') {
                <span class="text-tag text-accent-text">{{
                  'admin.billing.level.' + row.item.level | transloco
                }}</span>
              }
            </div>
          }
        </section>
      </div>
    } @else {
      <section class="rounded-card bg-card p-5 shadow-card">
        <app-skeleton-rows [rows]="4" />
      </section>
    }
  `,
})
export class WorkspaceBilling implements OnInit {
  private readonly api = inject(AdminApi);
  private readonly language = inject(LanguageService);

  readonly workspaceId = input.required<string>();
  /** Centers buy center plans, teachers teacher plans (D96). */
  readonly audience = input<PlanAudience>('TEACHER');

  protected readonly billing = signal<AdminWorkspaceBilling | null>(null);
  protected readonly plans = signal<PlanSummary[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The subscription the last recorded payment bought. */
  protected readonly done = signal<SubscriptionSummary | null>(null);

  protected readonly planId = signal('');
  protected readonly periodMonths = signal<PlanPeriod>(1);
  /** Pounds as typed; turned into piasters on submit. */
  protected readonly amount = signal('');
  protected readonly method = signal<PaymentMethod>('INSTAPAY');
  protected readonly paidOn = signal('');
  protected readonly reference = signal('');
  protected readonly notes = signal('');

  protected readonly methods = PAYMENT_METHODS;
  protected readonly referenceMax = REFERENCE_MAX;
  protected readonly notesMax = NOTES_MAX;
  protected readonly today = dayOf(new Date());

  /** Plans this workspace can pay for: its kind, active, not a trial, with at least one price. */
  protected readonly paidPlans = computed(() =>
    (this.plans() ?? []).filter(
      (p) =>
        p.audience === this.audience() &&
        p.isActive &&
        !p.isTrial &&
        PLAN_PERIODS.some((m) => p.prices[`${m}`] !== undefined),
    ),
  );
  protected readonly plan = computed(() => this.paidPlans().find((p) => p.id === this.planId()));
  protected readonly periods = computed(() => {
    const plan = this.plan();
    return plan ? PLAN_PERIODS.filter((m) => plan.prices[`${m}`] !== undefined) : [];
  });
  /** The plan's price for the chosen period, in piasters. */
  protected readonly listPrice = computed(() => this.plan()?.prices[`${this.periodMonths()}`]);
  protected readonly piasters = computed(() => {
    const text = this.amount().trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const value = Math.round(Number(text) * 100);
    return value <= 100_000_000 ? value : null;
  });
  protected readonly amountInvalid = computed(
    () => this.amount().trim() !== '' && this.piasters() === null,
  );
  protected readonly canSubmit = computed(
    () => !!this.plan() && this.piasters() !== null && this.paidOn() !== '',
  );

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const [billing, plans] = await Promise.all([
        this.api.billing(this.workspaceId()),
        this.api.plans(),
      ]);
      this.billing.set(billing);
      this.plans.set(plans);
    } catch {
      this.failed.set(true);
    }
  }

  protected tone(state: SubscriptionState): string {
    return STATE_TONE[state];
  }

  protected planName(sub: SubscriptionSummary): string {
    return this.language.lang() === 'ar' ? sub.plan.nameAr : sub.plan.nameEn;
  }

  protected planLabel(plan: PlanSummary): string {
    return this.language.lang() === 'ar' ? plan.nameAr : plan.nameEn;
  }

  protected pounds(piasters: number): string {
    return this.language.formatNumber(piasters / 100, { maximumFractionDigits: 2 });
  }

  protected rowState(sub: SubscriptionSummary, billing: AdminWorkspaceBilling): RowState {
    if (sub.canceledAt) return 'CANCELED';
    if (sub.id === billing.current?.id) return 'CURRENT';
    if (sub.id === billing.next?.id) return 'NEXT';
    const now = Date.now();
    if (Date.parse(sub.startsAt) > now) return 'SCHEDULED';
    // Still within its dates but no longer in force: an upgrade took its place (D64).
    return Date.parse(sub.endsAt) > now ? 'REPLACED' : 'ENDED';
  }

  protected paymentsOf(subscriptionId: string, billing: AdminWorkspaceBilling) {
    return billing.payments.filter((p) => p.subscriptionId === subscriptionId);
  }

  protected usageRows(billing: AdminWorkspaceBilling): { key: string; item: UsageItem }[] {
    return [
      { key: 'students', item: billing.usage.students },
      { key: 'assistants', item: billing.usage.assistants },
      { key: 'storageGb', item: billing.usage.storageGb },
      ...(billing.usage.branches ? [{ key: 'branches', item: billing.usage.branches }] : []),
      ...(billing.usage.teachers ? [{ key: 'teachers', item: billing.usage.teachers }] : []),
    ];
  }

  protected percent(item: UsageItem): number {
    if (item.limit <= 0) return item.used > 0 ? 100 : 0;
    return Math.min(100, (item.used / item.limit) * 100);
  }

  protected openForm(): void {
    this.done.set(null);
    this.error.set(null);
    this.method.set('INSTAPAY');
    this.paidOn.set(this.today);
    this.reference.set('');
    this.notes.set('');
    this.pickPlan(this.paidPlans()[0].id);
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.error.set(null);
  }

  protected pickPlan(id: string): void {
    this.planId.set(id);
    const periods = this.periods();
    if (!periods.includes(this.periodMonths())) this.periodMonths.set(periods[0]);
    this.fillAmount();
  }

  protected pickPeriod(months: number): void {
    this.periodMonths.set(months as PlanPeriod);
    this.fillAmount();
  }

  protected async submit(): Promise<void> {
    const piasters = this.piasters();
    if (!this.canSubmit() || piasters === null || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const before = new Set(this.billing()?.history.map((s) => s.id));
    try {
      const reference = this.reference().trim();
      const notes = this.notes().trim();
      const billing = await this.api.recordPayment(this.workspaceId(), {
        planId: this.planId(),
        periodMonths: this.periodMonths(),
        payment: {
          amountPiasters: piasters,
          method: this.method(),
          ...(reference ? { reference } : {}),
          ...(notes ? { notes } : {}),
          // Today means now; an earlier day is recorded at its noon, local time.
          ...(this.paidOn() !== this.today
            ? { paidAt: new Date(`${this.paidOn()}T12:00:00`).toISOString() }
            : {}),
        },
      });
      this.billing.set(billing);
      this.formOpen.set(false);
      this.done.set(billing.history.find((s) => !before.has(s.id)) ?? null);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  private fillAmount(): void {
    const price = this.listPrice();
    this.amount.set(price === undefined ? '' : String(price / 100));
  }
}
