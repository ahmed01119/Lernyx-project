import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  type FormGroup,
  ReactiveFormsModule,
  type ValidatorFn,
} from '@angular/forms';
import {
  INSTALLMENT_DAYS_MAX,
  INSTALLMENT_DAYS_MIN,
  type InstallmentOffer,
  INSTALLMENTS_MAX,
  INSTALLMENTS_MIN,
  type InstallmentTerms,
  splitPrice,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { startWith, switchMap } from 'rxjs';
import { FormField } from '../../shared/ui/form-field';
import type { FormState } from '../auth/form-helpers';
import { wholeBetween } from './number-check';
import { LxOfferPipe } from './price-text';

/** Checks a control only while installments are allowed. */
const whenSplit =
  (min: number, max: number): ValidatorFn =>
  (c: AbstractControl) => {
    if (!c.parent?.get('split')?.value) return null;
    const code = wholeBetween(String(c.value ?? '').trim(), min, max);
    return code ? { code } : null;
  };

/** The controls a price's form adds for paying it in parts (M8.3). */
export const installmentControls = () => ({
  split: [false],
  parts: ['3', whenSplit(INSTALLMENTS_MIN, INSTALLMENTS_MAX)],
  everyDays: ['30', whenSplit(INSTALLMENT_DAYS_MIN, INSTALLMENT_DAYS_MAX)],
});

export interface InstallmentValues {
  split: boolean;
  parts: string;
  everyDays: string;
}

export const installmentValues = (terms: InstallmentTerms | null): InstallmentValues => ({
  split: !!terms,
  parts: String(terms?.count ?? 3),
  everyDays: String(terms?.everyDays ?? 30),
});

export const installmentTerms = (v: InstallmentValues): InstallmentTerms | null =>
  v.split ? { count: Number(v.parts), everyDays: Number(v.everyDays) } : null;

/** Letting a price be paid in parts (M8.3): how many, how far apart, and what each comes to. */
@Component({
  selector: 'app-installment-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, FormField, LxOfferPipe],
  template: `
    <div [formGroup]="form()" class="flex flex-col gap-3 rounded-row bg-row p-4">
      <label class="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          class="lx-checkbox mt-0.5 flex-none"
          formControlName="split"
          (change)="recheck()"
        />
        <span class="flex flex-col">
          <span class="text-body font-medium">{{ 'installments.allow' | transloco }}</span>
          <span class="text-caption text-muted">{{ 'installments.allowHint' | transloco }}</span>
        </span>
      </label>
      @if (value().split) {
        <div class="grid gap-3 sm:grid-cols-2">
          <app-field
            [for]="name() + '-parts'"
            [label]="'installments.partsLabel' | transloco"
            [hint]="'installments.partsHint' | transloco: { min: partsMin, max: partsMax }"
            [error]="state().field('parts') ?? state().field('installments.count')"
          >
            <input
              class="lx-input num bg-card"
              [id]="name() + '-parts'"
              type="number"
              inputmode="numeric"
              [min]="partsMin"
              [max]="partsMax"
              step="1"
              formControlName="parts"
              [attr.aria-invalid]="!!state().field('parts')"
            />
          </app-field>
          <app-field
            [for]="name() + '-every'"
            [label]="'installments.everyLabel' | transloco"
            [hint]="'installments.everyHint' | transloco: { min: daysMin, max: daysMax }"
            [error]="state().field('everyDays')"
          >
            <input
              class="lx-input num bg-card"
              [id]="name() + '-every'"
              type="number"
              inputmode="numeric"
              [min]="daysMin"
              [max]="daysMax"
              step="1"
              formControlName="everyDays"
              [attr.aria-invalid]="
                !!(state().field('everyDays') ?? state().field('installments.everyDays'))
              "
            />
          </app-field>
        </div>
        @if (state().field('installments.everyDays')) {
          <span role="alert" class="text-caption text-accent-text">{{
            'installments.doesNotFit' | transloco
          }}</span>
        } @else if (preview(); as offer) {
          <p class="num m-0 text-caption">{{ offer | lxOffer }}</p>
        }
      }
    </div>
  `,
})
export class InstallmentFields {
  /** A price's form: `pounds`, and what `installmentControls` adds. */
  readonly form = input.required<FormGroup>();
  readonly state = input.required<FormState>();
  /** Starts the inputs' ids. */
  readonly name = input.required<string>();

  protected readonly partsMin = INSTALLMENTS_MIN;
  protected readonly partsMax = INSTALLMENTS_MAX;
  protected readonly daysMin = INSTALLMENT_DAYS_MIN;
  protected readonly daysMax = INSTALLMENT_DAYS_MAX;

  private readonly changes = toSignal(
    toObservable(this.form).pipe(switchMap((f) => f.valueChanges.pipe(startWith(null)))),
  );
  protected readonly value = computed(() => {
    this.changes();
    return this.form().getRawValue() as InstallmentValues & { pounds: string };
  });
  /** What the parts would be, once everything typed makes sense. */
  protected readonly preview = computed<InstallmentOffer | null>(() => {
    const { pounds, ...v } = this.value();
    const terms = installmentTerms(v);
    const price = Math.round(Number(pounds) * 100);
    const invalid = ['pounds', 'parts', 'everyDays'].some((c) => this.form().get(c)?.invalid);
    if (!terms || !price || invalid) return null;
    const amounts = splitPrice(price, terms.count);
    return amounts.some((a) => a < 100) ? null : { ...terms, amounts };
  });

  /** The two numbers are checked only while installments are allowed. */
  protected recheck(): void {
    for (const name of ['parts', 'everyDays']) this.form().get(name)?.updateValueAndValidity();
  }
}
