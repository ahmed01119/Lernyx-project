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
  COUPON_KINDS,
  COUPON_PERCENT_MAX,
  type CouponKind,
  PRICE_MAX_PIASTERS,
  REFERRAL_DAYS_MAX,
  REFERRAL_DAYS_MIN,
  REFERRAL_REWARDS_MAX,
  type ReferralBoard,
  type ReferralProgram,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState } from '../auth/form-helpers';
import { wholeBetween } from '../commerce/number-check';
import { ReferralsApi } from './referrals.api';

/** Checks a control only while another one has the given value. */
const when =
  (name: string, is: unknown, min: number, max: number): ValidatorFn =>
  (c) => {
    if (c.parent?.get(name)?.value !== is) return null;
    const code = wholeBetween(String(c.value ?? '').trim(), min, max);
    return code ? { code } : null;
  };

/** Turning referrals on or off, and what an invitation earns (M8.5). */
@Component({
  selector: 'app-referral-program-form',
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
      <label class="flex cursor-pointer items-start gap-2.5 rounded-row bg-row p-4">
        <input type="checkbox" class="lx-checkbox mt-0.5 flex-none" formControlName="active" />
        <span class="flex flex-col">
          <span class="text-body font-medium">{{ 'referrals.form.active' | transloco }}</span>
          <span class="text-caption text-muted">{{ 'referrals.form.activeHint' | transloco }}</span>
        </span>
      </label>

      <div class="grid items-start gap-4 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'referrals.form.kind' | transloco }}</span>
          <app-segmented
            [options]="kinds()"
            [value]="kind()"
            [label]="'referrals.form.kind' | transloco"
            (valueChange)="form.controls.kind.setValue($event)"
          />
        </div>
        @if (kind() === 'PERCENT') {
          <app-field
            for="referral-percent"
            [label]="'coupons.form.percent' | transloco"
            [hint]="'coupons.form.percentHint' | transloco: { max: percentMax }"
            [error]="state.field('percent')"
          >
            <input
              class="lx-input num"
              id="referral-percent"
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
            for="referral-pounds"
            [label]="'coupons.form.pounds' | transloco"
            [hint]="'coupons.form.poundsHint' | transloco"
            [error]="state.field('pounds')"
          >
            <input
              class="lx-input num"
              id="referral-pounds"
              type="number"
              inputmode="numeric"
              min="1"
              step="1"
              formControlName="pounds"
              [attr.aria-invalid]="!!state.field('pounds')"
            />
          </app-field>
        }
        <app-field
          for="referral-days"
          [label]="'referrals.form.days' | transloco"
          [hint]="'referrals.form.daysHint' | transloco: { min: daysMin, max: daysMax }"
          [error]="state.field('couponDays')"
        >
          <input
            class="lx-input num"
            id="referral-days"
            type="number"
            inputmode="numeric"
            [min]="daysMin"
            [max]="daysMax"
            step="1"
            formControlName="couponDays"
            [attr.aria-invalid]="!!state.field('couponDays')"
          />
        </app-field>
        <div class="flex flex-col gap-3 sm:pt-7">
          <label class="flex items-center gap-2 text-body">
            <input type="checkbox" class="lx-checkbox" formControlName="limited" />
            {{ 'referrals.form.limited' | transloco }}
          </label>
          @if (limited()) {
            <app-field
              for="referral-max"
              [label]="'referrals.form.max' | transloco"
              [error]="state.field('maxRewards')"
            >
              <input
                class="lx-input num max-w-40"
                id="referral-max"
                type="number"
                inputmode="numeric"
                min="1"
                step="1"
                formControlName="maxRewards"
                [attr.aria-invalid]="!!state.field('maxRewards')"
              />
            </app-field>
          }
        </div>
      </div>
      <p class="m-0 text-caption text-muted">{{ 'referrals.form.note' | transloco }}</p>

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ 'common.save' | transloco }}
        </button>
        @if (program()) {
          <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
            {{ 'common.cancel' | transloco }}
          </button>
        }
      </div>
    </form>
  `,
})
export class ReferralProgramForm implements OnInit {
  private readonly api = inject(ReferralsApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Null the first time. */
  readonly program = input<ReferralProgram | null>(null);
  readonly saved = output<ReferralBoard>();
  readonly cancelled = output();

  protected readonly percentMax = COUPON_PERCENT_MAX;
  protected readonly daysMin = REFERRAL_DAYS_MIN;
  protected readonly daysMax = REFERRAL_DAYS_MAX;
  protected readonly form = this.fb.group({
    active: [true],
    kind: this.fb.control<CouponKind>('PERCENT'),
    percent: ['10', when('kind', 'PERCENT', 1, COUPON_PERCENT_MAX)],
    pounds: ['', when('kind', 'AMOUNT', 1, PRICE_MAX_PIASTERS / 100)],
    couponDays: [
      '60',
      ((c) => {
        const code = wholeBetween(
          String(c.value ?? '').trim(),
          REFERRAL_DAYS_MIN,
          REFERRAL_DAYS_MAX,
        );
        return code ? { code } : null;
      }) as ValidatorFn,
    ],
    limited: [false],
    maxRewards: ['5', when('limited', true, 1, REFERRAL_REWARDS_MAX)],
  });
  protected readonly state = new FormState(this.form);
  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  protected readonly limited = toSignal(this.form.controls.limited.valueChanges, {
    initialValue: false,
  });
  protected readonly kinds = computed<SegmentOption<CouponKind>[]>(() => {
    this.language.lang();
    return COUPON_KINDS.map((value) => ({
      value,
      label: this.transloco.translate(`coupons.kind.${value}`),
    }));
  });

  constructor() {
    const { kind, percent, pounds, limited, maxRewards } = this.form.controls;
    kind.valueChanges.subscribe(() => {
      percent.updateValueAndValidity({ emitEvent: false });
      pounds.updateValueAndValidity({ emitEvent: false });
    });
    limited.valueChanges.subscribe(() => maxRewards.updateValueAndValidity({ emitEvent: false }));
  }

  ngOnInit(): void {
    const p = this.program();
    if (!p) return;
    const { discount } = p;
    this.form.patchValue({
      active: p.active,
      kind: discount.kind,
      ...(discount.kind === 'PERCENT'
        ? { percent: String(discount.percent) }
        : { pounds: String(discount.amountPiasters / 100) }),
      couponDays: String(p.couponDays),
      limited: p.maxRewards !== null,
      maxRewards: String(p.maxRewards ?? 5),
    });
    this.form.updateValueAndValidity();
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    let board: ReferralBoard | undefined;
    const ok = await this.state.submit(async () => {
      board = await this.api.save({
        active: v.active,
        discount:
          v.kind === 'PERCENT'
            ? { kind: 'PERCENT', percent: Number(v.percent) }
            : { kind: 'AMOUNT', amountPiasters: Number(v.pounds) * 100 },
        couponDays: Number(v.couponDays),
        maxRewards: v.limited ? Number(v.maxRewards) : null,
        version: this.program()?.version ?? 0,
      });
    });
    if (ok && board) this.saved.emit(board);
  }
}
