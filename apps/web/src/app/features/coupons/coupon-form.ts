import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import {
  cairoToday,
  type Coupon,
  COUPON_CODE_MAX,
  COUPON_KINDS,
  COUPON_PERCENT_MAX,
  COUPON_USES_MAX,
  type CouponKind,
  type CouponTargetOption,
  normalizeCoupon,
  PRICE_MAX_PIASTERS,
  type SaleTarget,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState, required } from '../auth/form-helpers';
import { wholeBetween } from '../commerce/number-check';
import { CouponsApi } from './coupons.api';

const couponCode: ValidatorFn = (c) =>
  !c.value || normalizeCoupon(String(c.value)) ? null : { code: 'INVALID_COUPON' };

/** Checks a control only while another one has the given value. */
const when =
  (name: string, is: unknown, check: (value: string) => string | null): ValidatorFn =>
  (c) => {
    if (c.parent?.get(name)?.value !== is) return null;
    const code = check(String(c.value ?? '').trim());
    return code ? { code } : null;
  };

/**
 * Makes a coupon (M8.1), or changes the limits of one: its code, discount and what it is for stay
 * as made, since students may already have been told them.
 */
@Component({
  selector: 'app-coupon-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, Segmented],
  template: `
    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-4"
      [class.lx-shake]="state.shake()"
      novalidate
    >
      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }
      @if (!coupon()) {
        <div class="grid gap-4 sm:grid-cols-2">
          <app-field
            for="coupon-code"
            [label]="'coupons.form.code' | transloco"
            [hint]="'coupons.form.codeHint' | transloco"
            [error]="state.field('code')"
          >
            <input
              class="lx-input num uppercase"
              id="coupon-code"
              formControlName="code"
              dir="ltr"
              autocomplete="off"
              spellcheck="false"
              [maxlength]="codeMax"
              [attr.aria-invalid]="!!state.field('code')"
            />
          </app-field>
          <app-field for="coupon-target" [label]="'coupons.form.target' | transloco">
            <select class="lx-input" id="coupon-target" formControlName="target">
              <option value="">{{ 'coupons.everything' | transloco }}</option>
              @if (courses().length) {
                <optgroup [label]="'nav.courses' | transloco">
                  @for (t of courses(); track t.id) {
                    <option [value]="'COURSE:' + t.id">{{ t.title }}</option>
                  }
                </optgroup>
              }
              @if (books().length) {
                <optgroup [label]="'nav.books' | transloco">
                  @for (t of books(); track t.id) {
                    <option [value]="'BOOK:' + t.id">{{ t.title }}</option>
                  }
                </optgroup>
              }
              @if (bundles().length) {
                <optgroup [label]="'nav.bundles' | transloco">
                  @for (t of bundles(); track t.id) {
                    <option [value]="'BUNDLE:' + t.id">{{ t.title }}</option>
                  }
                </optgroup>
              }
            </select>
          </app-field>
        </div>

        <div class="grid items-start gap-4 sm:grid-cols-2">
          <div class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'coupons.form.kind' | transloco }}</span>
            <app-segmented
              [options]="kinds()"
              [value]="kind()"
              [label]="'coupons.form.kind' | transloco"
              (valueChange)="form.controls.kind.setValue($event)"
            />
          </div>
          @if (kind() === 'PERCENT') {
            <app-field
              for="coupon-percent"
              [label]="'coupons.form.percent' | transloco"
              [hint]="'coupons.form.percentHint' | transloco: { max: percentMax }"
              [error]="state.field('percent')"
            >
              <input
                class="lx-input num"
                id="coupon-percent"
                type="number"
                inputmode="numeric"
                min="1"
                [max]="percentMax"
                step="1"
                formControlName="percent"
                [attr.aria-invalid]="!!state.field('percent')"
              />
            </app-field>
          } @else {
            <app-field
              for="coupon-pounds"
              [label]="'coupons.form.pounds' | transloco"
              [hint]="'coupons.form.poundsHint' | transloco"
              [error]="state.field('pounds')"
            >
              <input
                class="lx-input num"
                id="coupon-pounds"
                type="number"
                inputmode="numeric"
                min="1"
                step="1"
                formControlName="pounds"
                [attr.aria-invalid]="!!state.field('pounds')"
              />
            </app-field>
          }
        </div>
      }

      <div class="flex flex-col gap-3 rounded-row bg-row p-3">
        @if (!coupon()) {
          <label class="flex items-center gap-2 text-body">
            <input type="checkbox" class="lx-checkbox" formControlName="oncePerStudent" />
            {{ 'coupons.form.once' | transloco }}
          </label>
        }
        <label class="flex items-center gap-2 text-body">
          <input type="checkbox" class="lx-checkbox" formControlName="limited" />
          {{ 'coupons.form.limited' | transloco }}
        </label>
        @if (limited()) {
          <app-field
            for="coupon-uses"
            [label]="'coupons.form.maxUses' | transloco"
            [hint]="'coupons.form.maxUsesHint' | transloco"
            [error]="state.field('maxUses')"
          >
            <input
              class="lx-input num max-w-40 bg-card"
              id="coupon-uses"
              type="number"
              inputmode="numeric"
              min="1"
              step="1"
              formControlName="maxUses"
              [attr.aria-invalid]="!!state.field('maxUses')"
            />
          </app-field>
        }
        <label class="flex items-center gap-2 text-body">
          <input type="checkbox" class="lx-checkbox" formControlName="dated" />
          {{ 'coupons.form.dated' | transloco }}
        </label>
        @if (dated()) {
          <app-field
            for="coupon-expires"
            [label]="'coupons.form.expiresOn' | transloco"
            [hint]="'coupons.form.expiresOnHint' | transloco"
            [error]="state.field('expiresOn')"
          >
            <input
              class="lx-input num max-w-56 bg-card"
              id="coupon-expires"
              type="date"
              [min]="today"
              formControlName="expiresOn"
              [attr.aria-invalid]="!!state.field('expiresOn')"
            />
          </app-field>
        }
      </div>

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ (coupon() ? 'common.save' : 'coupons.form.submit') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class CouponForm implements OnInit {
  private readonly api = inject(CouponsApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** The coupon whose limits change; null makes a new one. */
  readonly coupon = input<Coupon | null>(null);
  readonly targets = input<CouponTargetOption[]>([]);
  readonly saved = output<Coupon[]>();
  readonly cancelled = output();

  protected readonly today = cairoToday();
  protected readonly codeMax = COUPON_CODE_MAX;
  protected readonly percentMax = COUPON_PERCENT_MAX;
  protected readonly form = this.fb.group({
    code: ['', [required, couponCode]],
    target: [''],
    kind: this.fb.control<CouponKind>('PERCENT'),
    percent: ['10', when('kind', 'PERCENT', (v) => wholeBetween(v, 1, COUPON_PERCENT_MAX))],
    pounds: ['', when('kind', 'AMOUNT', (v) => wholeBetween(v, 1, PRICE_MAX_PIASTERS / 100))],
    oncePerStudent: [true],
    limited: [false],
    maxUses: ['50', when('limited', true, (v) => wholeBetween(v, 1, COUPON_USES_MAX))],
    dated: [false],
    expiresOn: ['', when('dated', true, (v) => this.dayError(v))],
  });
  protected readonly state = new FormState(this.form);
  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  protected readonly limited = toSignal(this.form.controls.limited.valueChanges, {
    initialValue: false,
  });
  protected readonly dated = toSignal(this.form.controls.dated.valueChanges, {
    initialValue: false,
  });

  protected readonly courses = computed(() => this.targets().filter((t) => t.kind === 'COURSE'));
  protected readonly books = computed(() => this.targets().filter((t) => t.kind === 'BOOK'));
  protected readonly bundles = computed(() => this.targets().filter((t) => t.kind === 'BUNDLE'));
  protected readonly kinds = computed<SegmentOption<CouponKind>[]>(() => {
    this.language.lang();
    return COUPON_KINDS.map((value) => ({
      value,
      label: this.transloco.translate(`coupons.kind.${value}`),
    }));
  });

  constructor() {
    const { kind, percent, pounds, limited, maxUses, dated, expiresOn } = this.form.controls;
    kind.valueChanges.subscribe(() => {
      percent.updateValueAndValidity({ emitEvent: false });
      pounds.updateValueAndValidity({ emitEvent: false });
    });
    limited.valueChanges.subscribe(() => maxUses.updateValueAndValidity({ emitEvent: false }));
    dated.valueChanges.subscribe(() => expiresOn.updateValueAndValidity({ emitEvent: false }));
  }

  ngOnInit(): void {
    const c = this.coupon();
    if (!c) return;
    this.form.patchValue({
      code: c.code,
      limited: c.maxUses !== null,
      maxUses: String(c.maxUses ?? 50),
      dated: !!c.expiresOn,
      expiresOn: c.expiresOn ?? '',
    });
    this.form.updateValueAndValidity();
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    const limits = {
      maxUses: v.limited ? Number(v.maxUses) : null,
      expiresOn: v.dated ? v.expiresOn : null,
    };
    const coupon = this.coupon();
    let list: Coupon[] | undefined;
    const ok = await this.state.submit(async () => {
      if (coupon) {
        list = await this.api.save(coupon, limits);
        return;
      }
      const [kind, id] = v.target.split(':') as [SaleTarget['kind'], string];
      list = await this.api.create({
        ...limits,
        code: v.code,
        discount:
          v.kind === 'PERCENT'
            ? { kind: 'PERCENT', percent: Number(v.percent) }
            : { kind: 'AMOUNT', amountPiasters: Number(v.pounds) * 100 },
        target: v.target ? { kind, id } : null,
        oncePerStudent: v.oncePerStudent,
      });
    });
    if (ok && list) this.saved.emit(list);
  }

  /** A day already past is fine only when the coupon has it already. */
  private dayError(value: string): string | null {
    if (!value) return 'REQUIRED';
    return value < this.today && value !== this.coupon()?.expiresOn ? 'PAST' : null;
  }
}
