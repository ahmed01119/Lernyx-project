import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { type PlanAudience, PLAN_PERIODS, type PlanPeriod, type PlanSummary } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { AdminApi } from './admin.api';

/**
 * - `create`: a new paid plan (code, names, order, limits, prices).
 * - `details`: names, order, offered or not. Running subscriptions are unaffected.
 * - `terms`: limits and prices, saved as a new version for future subscriptions (W7).
 */
export type PlanFormMode = 'create' | 'details' | 'terms';

type Prices = Record<`${PlanPeriod}`, string>;

const CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const NAME_MIN = 2;
const NAME_MAX = 60;
const WHOLE = /^\d+$/;
const MONEY = /^\d+(\.\d{1,2})?$/;

/** A whole number in [min, max], or null. */
function whole(text: string, min: number, max: number): number | null {
  const t = text.trim();
  if (!WHOLE.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/** Pounds as typed to piasters, or null; empty is "not offered" and handled by the caller. */
function piasters(text: string): number | null {
  const t = text.trim();
  if (!MONEY.test(t)) return null;
  const n = Math.round(Number(t) * 100);
  return n <= 100_000_000 ? n : null;
}

/** One plan form of the plans page (A4). Money is typed in pounds and sent in piasters. */
@Component({
  selector: 'app-plan-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Alert, Autofocus, Button, FormField, Segmented],
  template: `
    <form
      class="flex flex-col gap-4"
      (submit)="$event.preventDefault(); submit()"
      novalidate
      [attr.aria-label]="'admin.plans.form.title.' + mode() | transloco"
    >
      @if (mode() === 'create') {
        <div class="flex flex-col gap-1.5">
          <span class="text-caption font-medium" id="plan-audience-label">{{
            'admin.plans.form.audience' | transloco
          }}</span>
          <app-segmented
            class="sm:max-w-xs"
            [options]="audiences()"
            [label]="'admin.plans.form.audience' | transloco"
            [(value)]="audience"
          />
          <span class="text-caption text-muted">{{
            'admin.plans.form.audienceHint' | transloco
          }}</span>
        </div>
      }

      @if (mode() !== 'terms') {
        <div class="grid gap-4 sm:grid-cols-2">
          @if (mode() === 'create') {
            <app-field
              for="plan-code"
              [label]="'admin.plans.form.code' | transloco"
              [hint]="'admin.plans.form.codeHint' | transloco"
              [error]="err('code', codeError())"
            >
              <input
                #codeBox
                appAutofocus
                id="plan-code"
                class="lx-input num uppercase"
                dir="ltr"
                maxlength="40"
                autocomplete="off"
                [value]="code()"
                (input)="code.set(codeBox.value.toUpperCase())"
                [attr.aria-invalid]="!!err('code', codeError()) || null"
              />
            </app-field>
          }
          <app-field
            for="plan-order"
            [label]="'admin.plans.form.sortOrder' | transloco"
            [hint]="'admin.plans.form.sortOrderHint' | transloco"
            [error]="err('sortOrder', sortOrderError())"
          >
            <input
              #orderBox
              id="plan-order"
              class="lx-input num"
              type="number"
              inputmode="numeric"
              min="0"
              max="1000"
              dir="ltr"
              [value]="sortOrder()"
              (input)="sortOrder.set(orderBox.value)"
              [attr.aria-invalid]="!!err('sortOrder', sortOrderError()) || null"
            />
          </app-field>
          <app-field
            for="plan-name-ar"
            [label]="'admin.plans.form.nameAr' | transloco"
            [error]="err('nameAr', nameError(nameAr()))"
          >
            <input
              #nameArBox
              [appAutofocus]="mode() === 'details'"
              id="plan-name-ar"
              class="lx-input"
              dir="rtl"
              lang="ar"
              [attr.maxlength]="nameMax"
              [value]="nameAr()"
              (input)="nameAr.set(nameArBox.value)"
              [attr.aria-invalid]="!!err('nameAr', nameError(nameAr())) || null"
            />
          </app-field>
          <app-field
            for="plan-name-en"
            [label]="'admin.plans.form.nameEn' | transloco"
            [error]="err('nameEn', nameError(nameEn()))"
          >
            <input
              #nameEnBox
              id="plan-name-en"
              class="lx-input"
              dir="ltr"
              lang="en"
              [attr.maxlength]="nameMax"
              [value]="nameEn()"
              (input)="nameEn.set(nameEnBox.value)"
              [attr.aria-invalid]="!!err('nameEn', nameError(nameEn())) || null"
            />
          </app-field>
        </div>
      }

      @if (mode() !== 'details') {
        <div class="flex items-start gap-2.5 text-caption">
          <input
            #ownBox
            id="plan-own-platform"
            type="checkbox"
            class="lx-checkbox mt-px"
            [checked]="ownPlatform()"
            (change)="ownPlatform.set(ownBox.checked)"
          />
          <label for="plan-own-platform" class="flex cursor-pointer flex-col gap-0.5">
            <span class="font-medium">{{ 'admin.plans.form.ownPlatform' | transloco }}</span>
            <span class="text-muted">{{ 'admin.plans.form.ownPlatformHint' | transloco }}</span>
          </label>
        </div>
      }

      @if (mode() === 'details' && !isTrial()) {
        <div class="flex items-start gap-2.5 text-caption">
          <input
            #activeBox
            id="plan-active"
            type="checkbox"
            class="lx-checkbox mt-px"
            [checked]="isActive()"
            (change)="isActive.set(activeBox.checked)"
          />
          <label for="plan-active" class="flex cursor-pointer flex-col gap-0.5">
            <span class="font-medium">{{ 'admin.plans.form.isActive' | transloco }}</span>
            <span class="text-muted">{{ 'admin.plans.form.isActiveHint' | transloco }}</span>
          </label>
        </div>
      }

      @if (mode() !== 'details') {
        <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
          <legend class="mb-3 p-0 text-caption font-semibold">
            {{ 'admin.plans.form.limits' | transloco }}
          </legend>
          <div class="grid gap-4" [class]="forCenters() ? 'sm:grid-cols-4' : 'sm:grid-cols-3'">
            <app-field
              for="plan-students"
              [label]="'admin.plans.form.maxStudents' | transloco"
              [error]="err('maxStudents', need(maxStudents(), students()))"
            >
              <input
                #studentsBox
                [appAutofocus]="mode() === 'terms'"
                id="plan-students"
                class="lx-input num"
                type="number"
                inputmode="numeric"
                min="1"
                dir="ltr"
                [value]="maxStudents()"
                (input)="maxStudents.set(studentsBox.value)"
                [attr.aria-invalid]="!!err('maxStudents', need(maxStudents(), students())) || null"
              />
            </app-field>
            <app-field
              for="plan-storage"
              [label]="'admin.plans.form.maxStorageGb' | transloco"
              [error]="err('maxStorageGb', need(maxStorageGb(), storage()))"
            >
              <input
                #storageBox
                id="plan-storage"
                class="lx-input num"
                type="number"
                inputmode="numeric"
                min="0"
                dir="ltr"
                [value]="maxStorageGb()"
                (input)="maxStorageGb.set(storageBox.value)"
                [attr.aria-invalid]="!!err('maxStorageGb', need(maxStorageGb(), storage())) || null"
              />
            </app-field>
            <app-field
              for="plan-assistants"
              [label]="'admin.plans.form.maxAssistants' | transloco"
              [error]="err('maxAssistants', need(maxAssistants(), assistants()))"
            >
              <input
                #assistantsBox
                id="plan-assistants"
                class="lx-input num"
                type="number"
                inputmode="numeric"
                min="0"
                dir="ltr"
                [value]="maxAssistants()"
                (input)="maxAssistants.set(assistantsBox.value)"
                [attr.aria-invalid]="
                  !!err('maxAssistants', need(maxAssistants(), assistants())) || null
                "
              />
            </app-field>
            @if (forCenters()) {
              <app-field
                for="plan-branches"
                [label]="'admin.plans.form.maxBranches' | transloco"
                [error]="err('maxBranches', need(maxBranches(), branches()))"
              >
                <input
                  #branchesBox
                  id="plan-branches"
                  class="lx-input num"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  dir="ltr"
                  [value]="maxBranches()"
                  (input)="maxBranches.set(branchesBox.value)"
                  [attr.aria-invalid]="
                    !!err('maxBranches', need(maxBranches(), branches())) || null
                  "
                />
              </app-field>
              <app-field
                for="plan-teachers"
                [label]="'admin.plans.form.maxTeachers' | transloco"
                [error]="err('maxTeachers', need(maxTeachers(), teachers()))"
              >
                <input
                  #teachersBox
                  id="plan-teachers"
                  class="lx-input num"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  dir="ltr"
                  [value]="maxTeachers()"
                  (input)="maxTeachers.set(teachersBox.value)"
                  [attr.aria-invalid]="
                    !!err('maxTeachers', need(maxTeachers(), teachers())) || null
                  "
                />
              </app-field>
            }
          </div>
        </fieldset>

        @if (isTrial()) {
          <app-field
            for="plan-trial"
            class="sm:max-w-xs"
            [label]="'admin.plans.form.trialMonths' | transloco"
            [error]="err('trialMonths', need(trialMonths(), months()))"
          >
            <input
              #trialBox
              id="plan-trial"
              class="lx-input num"
              type="number"
              inputmode="numeric"
              min="1"
              max="12"
              dir="ltr"
              [value]="trialMonths()"
              (input)="trialMonths.set(trialBox.value)"
              [attr.aria-invalid]="!!err('trialMonths', need(trialMonths(), months())) || null"
            />
          </app-field>
        } @else {
          <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
            <legend class="mb-1 p-0 text-caption font-semibold">
              {{ 'admin.plans.form.prices' | transloco }}
            </legend>
            <p class="m-0 text-caption text-muted">
              {{ 'admin.plans.form.pricesHint' | transloco }}
            </p>
            <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
              @for (period of periods; track period) {
                <app-field
                  [for]="'plan-price-' + period"
                  [label]="period | lxCount: 'admin.billing.months'"
                  [error]="priceInvalid(period) ? 'INVALID' : null"
                >
                  <input
                    #priceBox
                    [id]="'plan-price-' + period"
                    class="lx-input num"
                    type="number"
                    inputmode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    [placeholder]="'admin.plans.form.notOffered' | transloco"
                    [value]="prices()[key(period)]"
                    (input)="setPrice(period, priceBox.value)"
                    [attr.aria-invalid]="priceInvalid(period) || null"
                  />
                </app-field>
              }
            </div>
            @if (tried() && !anyPrice()) {
              <span class="text-caption text-accent-text">{{
                'admin.plans.form.needPrice' | transloco
              }}</span>
            }
          </fieldset>
        }

        @if (mode() === 'terms') {
          <p class="m-0 rounded-row bg-row px-3.5 py-2.5 text-caption">
            {{
              'admin.plans.form.versionNote' | transloco: { version: (plan()?.version ?? 0) + 1 }
            }}
          </p>
        }
      }

      @if (error(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" size="sm" [loading]="busy()">
          {{ 'admin.plans.form.submit.' + mode() | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="canceled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class PlanForm implements OnInit {
  private readonly api = inject(AdminApi);
  private readonly labels = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly mode = input.required<PlanFormMode>();
  /** The plan being edited; none when creating. */
  readonly plan = input<PlanSummary | null>(null);
  readonly saved = output<PlanSummary>();
  readonly canceled = output();

  protected readonly periods = PLAN_PERIODS;
  protected readonly nameMax = NAME_MAX;

  protected readonly code = signal('');
  protected readonly nameAr = signal('');
  protected readonly nameEn = signal('');
  protected readonly sortOrder = signal('0');
  protected readonly isActive = signal(true);
  protected readonly ownPlatform = signal(false);
  protected readonly maxStudents = signal('');
  protected readonly maxStorageGb = signal('');
  protected readonly maxAssistants = signal('');
  protected readonly maxBranches = signal('1');
  protected readonly maxTeachers = signal('5');
  /** Who a new plan is for; fixed once created (D96). */
  protected readonly audience = signal<PlanAudience>('TEACHER');
  protected readonly trialMonths = signal('');
  protected readonly prices = signal<Prices>({ '1': '', '3': '', '6': '', '12': '' });

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Errors show once a save was tried; the API's field codes override the client's. */
  protected readonly tried = signal(false);
  private readonly serverErrors = signal<{ field: string; code: string }[]>([]);

  protected readonly isTrial = computed(() => this.plan()?.isTrial ?? false);
  protected readonly forCenters = computed(
    () => (this.plan()?.audience ?? this.audience()) === 'CENTER',
  );
  protected readonly audiences = computed<SegmentOption<PlanAudience>[]>(() => {
    this.language.lang();
    return [
      { value: 'TEACHER', label: this.labels.translate('admin.plans.audience.TEACHER') },
      { value: 'CENTER', label: this.labels.translate('admin.plans.audience.CENTER') },
    ];
  });
  protected readonly branches = computed(() => whole(this.maxBranches(), 0, 1_000));
  protected readonly teachers = computed(() => whole(this.maxTeachers(), 0, 1_000));
  protected readonly students = computed(() => whole(this.maxStudents(), 1, 1_000_000));
  protected readonly storage = computed(() => whole(this.maxStorageGb(), 0, 100_000));
  protected readonly assistants = computed(() => whole(this.maxAssistants(), 0, 1_000));
  protected readonly months = computed(() => whole(this.trialMonths(), 1, 12));
  protected readonly order = computed(() => whole(this.sortOrder(), 0, 1000));
  protected readonly anyPrice = computed(() =>
    PLAN_PERIODS.some((p) => this.prices()[`${p}`].trim() !== ''),
  );

  ngOnInit(): void {
    const plan = this.plan();
    if (!plan) return;
    this.nameAr.set(plan.nameAr);
    this.nameEn.set(plan.nameEn);
    this.sortOrder.set(String(plan.sortOrder));
    this.isActive.set(plan.isActive);
    this.ownPlatform.set(plan.limits.ownPlatform);
    this.maxStudents.set(String(plan.limits.maxStudents));
    this.maxStorageGb.set(String(plan.limits.maxStorageGb));
    this.maxAssistants.set(String(plan.limits.maxAssistants));
    this.maxBranches.set(String(plan.limits.maxBranches));
    this.maxTeachers.set(String(plan.limits.maxTeachers));
    this.trialMonths.set(plan.trialMonths ? String(plan.trialMonths) : '');
    const prices = { ...this.prices() };
    for (const p of PLAN_PERIODS) {
      const value = plan.prices[`${p}`];
      prices[`${p}`] = value === undefined ? '' : String(value / 100);
    }
    this.prices.set(prices);
  }

  protected key(period: PlanPeriod): `${PlanPeriod}` {
    return `${period}`;
  }

  protected setPrice(period: PlanPeriod, value: string): void {
    this.prices.update((p) => ({ ...p, [`${period}`]: value }));
  }

  protected priceInvalid(period: PlanPeriod): boolean {
    const text = this.prices()[`${period}`];
    return text.trim() !== '' && piasters(text) === null;
  }

  protected codeError(): string | false {
    if (this.code().trim() === '') return 'REQUIRED';
    return CODE.test(this.code()) ? false : 'INVALID';
  }

  protected sortOrderError(): string | false {
    return this.need(this.sortOrder(), this.order());
  }

  /** REQUIRED when empty, INVALID when out of range, false when fine. */
  protected need(text: string, value: number | null): string | false {
    if (text.trim() === '') return 'REQUIRED';
    return value === null ? 'INVALID' : false;
  }

  protected nameError(value: string): string | false {
    const length = value.trim().length;
    if (length === 0) return 'REQUIRED';
    if (length < NAME_MIN) return 'TOO_SHORT';
    return false;
  }

  /** The code to show for a field: the API's, else the client check's once a save was tried. */
  protected err(field: string, local: boolean | string): string | null {
    const server = this.serverErrors().find((e) => e.field === field)?.code;
    // The generic TAKEN text speaks of accounts.
    if (server) return field === 'code' && server === 'TAKEN' ? 'CODE_TAKEN' : server;
    if (!this.tried() || !local) return null;
    return typeof local === 'string' ? local : 'INVALID';
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    this.tried.set(true);
    this.serverErrors.set([]);
    this.error.set(null);
    if (!this.valid()) return;
    this.busy.set(true);
    try {
      this.saved.emit(await this.send());
    } catch (e) {
      const error = toApiError(e);
      this.serverErrors.set(error.fieldErrors);
      this.error.set(error.fieldErrors.length ? null : error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  private valid(): boolean {
    const mode = this.mode();
    if (mode !== 'terms') {
      if (mode === 'create' && this.codeError()) return false;
      if (this.nameError(this.nameAr()) || this.nameError(this.nameEn())) return false;
      if (this.order() === null) return false;
    }
    if (mode !== 'details') {
      if (this.students() === null || this.storage() === null || this.assistants() === null) {
        return false;
      }
      if (this.forCenters() && (this.branches() === null || this.teachers() === null)) return false;
      if (this.isTrial()) return this.months() !== null;
      if (!this.anyPrice() || PLAN_PERIODS.some((p) => this.priceInvalid(p))) return false;
    }
    return true;
  }

  private terms() {
    const prices: Partial<Record<`${PlanPeriod}`, number>> = {};
    for (const p of PLAN_PERIODS) {
      const text = this.prices()[`${p}`];
      if (text.trim() !== '') prices[`${p}`] = piasters(text)!;
    }
    return {
      maxStudents: this.students()!,
      maxStorageGb: this.storage()!,
      maxAssistants: this.assistants()!,
      ownPlatform: this.ownPlatform(),
      maxBranches: this.forCenters() ? this.branches()! : 0,
      maxTeachers: this.forCenters() ? this.teachers()! : 0,
      prices: this.isTrial() ? {} : prices,
      ...(this.isTrial() ? { trialMonths: this.months()! } : {}),
    };
  }

  private send(): Promise<PlanSummary> {
    const plan = this.plan();
    switch (this.mode()) {
      case 'create':
        return this.api.createPlan({
          code: this.code(),
          nameAr: this.nameAr().trim(),
          nameEn: this.nameEn().trim(),
          sortOrder: this.order()!,
          audience: this.audience(),
          ...this.terms(),
        });
      case 'details':
        return this.api.updatePlan(plan!.id, {
          nameAr: this.nameAr().trim(),
          nameEn: this.nameEn().trim(),
          sortOrder: this.order()!,
          ...(plan!.isTrial ? {} : { isActive: this.isActive() }),
        });
      case 'terms':
        return this.api.newPlanVersion(plan!.id, this.terms());
    }
  }
}
