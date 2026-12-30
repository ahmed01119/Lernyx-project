import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidatorFn,
} from '@angular/forms';
import {
  ACCESS_DAYS_MAX,
  type AccessKind,
  type AccessTargetOption,
  type AccessTerms,
  cairoToday,
  CODE_BATCH_MAX,
  CODE_LABEL_MAX,
  type CodeBatch,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState, required } from '../auth/form-helpers';
import { wholeBetween } from '../commerce/number-check';
import { whenKind } from '../commerce/price-card';
import { LxAccessPipe } from '../commerce/price-text';
import { CodesApi } from './codes.api';

const count: ValidatorFn = (c) => {
  const code = wholeBetween(String(c.value ?? '').trim(), 1, CODE_BATCH_MAX);
  return code ? { code } : null;
};

const redeemBy: ValidatorFn = (c: AbstractControl) => {
  if (!c.parent?.get('limited')?.value) return null;
  const value = String(c.value ?? '');
  if (!value) return { code: 'REQUIRED' };
  return value < cairoToday() ? { code: 'PAST' } : null;
};

/**
 * Makes a batch of prepaid codes (M2.2a): for which course or book, how many, a name to tell
 * batches apart, the access a code gives (from the item's price terms, which the teacher may
 * change), and an optional last day to use the codes.
 */
@Component({
  selector: 'app-batch-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, Segmented, LxAccessPipe],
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
      <div class="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <app-field
          for="batch-target"
          [label]="'codes.form.target' | transloco"
          [error]="state.field('target')"
        >
          <select
            class="lx-input"
            id="batch-target"
            formControlName="target"
            [attr.aria-invalid]="!!state.field('target')"
          >
            <option value="" disabled>{{ 'students.grant.choose' | transloco }}</option>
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
          </select>
        </app-field>
        <app-field
          for="batch-count"
          [label]="'codes.form.count' | transloco"
          [hint]="'codes.form.countHint' | transloco: { max: max }"
          [error]="state.field('count')"
        >
          <input
            class="lx-input num"
            id="batch-count"
            type="number"
            inputmode="numeric"
            min="1"
            [max]="max"
            step="1"
            formControlName="count"
            [attr.aria-invalid]="!!state.field('count')"
          />
        </app-field>
      </div>

      <app-field
        for="batch-label"
        [label]="'codes.form.label' | transloco"
        [hint]="'codes.form.labelHint' | transloco"
        [error]="state.field('label')"
      >
        <input
          class="lx-input"
          id="batch-label"
          formControlName="label"
          [maxlength]="labelMax"
          [attr.aria-invalid]="!!state.field('label')"
        />
      </app-field>

      <div class="flex flex-col gap-2">
        <span class="text-caption font-medium">{{ 'codes.form.access' | transloco }}</span>
        <app-segmented
          [options]="kinds()"
          [value]="kind()"
          [label]="'codes.form.access' | transloco"
          (valueChange)="form.controls.kind.setValue($event)"
        />
        @if (chosen()?.access; as terms) {
          <span class="text-caption text-muted">{{
            'students.grant.fromPrice' | transloco: { terms: (terms | lxAccess) }
          }}</span>
        }
      </div>
      @switch (kind()) {
        @case ('UNTIL_DATE') {
          <app-field
            for="batch-until"
            [label]="'pricing.untilLabel' | transloco"
            [error]="state.field('until') ?? state.field('access.until')"
          >
            <input
              class="lx-input num max-w-56"
              id="batch-until"
              type="date"
              [min]="today"
              formControlName="until"
              [attr.aria-invalid]="!!(state.field('until') ?? state.field('access.until'))"
            />
          </app-field>
        }
        @case ('DAYS') {
          <app-field
            for="batch-days"
            [label]="'pricing.daysLabel' | transloco"
            [hint]="'codes.form.daysHint' | transloco"
            [error]="state.field('days') ?? state.field('access.days')"
          >
            <input
              class="lx-input num max-w-32"
              id="batch-days"
              type="number"
              inputmode="numeric"
              min="1"
              [max]="daysMax"
              step="1"
              formControlName="days"
              [attr.aria-invalid]="!!(state.field('days') ?? state.field('access.days'))"
            />
          </app-field>
        }
        @default {
          <p class="m-0 text-caption text-muted">{{ 'pricing.foreverHint' | transloco }}</p>
        }
      }

      <div class="flex flex-col gap-3 rounded-row bg-row p-3">
        <label class="flex items-center gap-2 text-body">
          <input type="checkbox" class="lx-checkbox" formControlName="limited" />
          {{ 'codes.form.limited' | transloco }}
        </label>
        @if (limited()) {
          <app-field
            for="batch-redeem-by"
            [label]="'codes.form.redeemBy' | transloco"
            [hint]="'codes.form.redeemByHint' | transloco"
            [error]="state.field('redeemBy')"
          >
            <input
              class="lx-input num max-w-56"
              id="batch-redeem-by"
              type="date"
              [min]="today"
              formControlName="redeemBy"
              [attr.aria-invalid]="!!state.field('redeemBy')"
            />
          </app-field>
        }
      </div>

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ 'codes.form.submit' | transloco }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class BatchForm {
  private readonly api = inject(CodesApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly taxonomy = inject(Taxonomy);

  readonly targets = input.required<AccessTargetOption[]>();
  readonly created = output<CodeBatch>();
  readonly cancelled = output();

  protected readonly today = cairoToday();
  protected readonly max = CODE_BATCH_MAX;
  protected readonly labelMax = CODE_LABEL_MAX;
  protected readonly daysMax = ACCESS_DAYS_MAX;
  protected readonly form = this.fb.group({
    target: ['', required],
    count: ['50', count],
    label: ['', required],
    kind: this.fb.control<AccessKind>('UNTIL_DATE'),
    until: [
      '',
      whenKind('UNTIL_DATE', (v) => (!v ? 'REQUIRED' : v < cairoToday() ? 'PAST' : null)),
    ],
    days: ['30', whenKind('DAYS', (v) => wholeBetween(v, 1, ACCESS_DAYS_MAX))],
    limited: [false],
    redeemBy: ['', redeemBy],
  });
  protected readonly state = new FormState(this.form);
  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  protected readonly limited = toSignal(this.form.controls.limited.valueChanges, {
    initialValue: false,
  });
  private readonly targetValue = toSignal(this.form.controls.target.valueChanges, {
    initialValue: '',
  });

  protected readonly courses = computed(() => this.targets().filter((t) => t.kind === 'COURSE'));
  protected readonly books = computed(() => this.targets().filter((t) => t.kind === 'BOOK'));
  protected readonly chosen = computed(() => {
    const [kind, id] = this.targetValue().split(':');
    return this.targets().find((t) => t.kind === kind && t.id === id) ?? null;
  });
  protected readonly kinds = computed<SegmentOption<AccessKind>[]>(() => {
    this.language.lang();
    return (['UNTIL_DATE', 'DAYS', 'FOREVER'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`pricing.kind.${value}`),
    }));
  });

  constructor() {
    void this.taxonomy.load().then(
      () => {
        if (!this.form.controls.until.value) this.form.controls.until.setValue(this.yearEnd());
      },
      () => undefined,
    );
    this.form.controls.kind.valueChanges.subscribe(() => {
      this.form.controls.until.updateValueAndValidity({ emitEvent: false });
      this.form.controls.days.updateValueAndValidity({ emitEvent: false });
    });
    this.form.controls.limited.valueChanges.subscribe(() =>
      this.form.controls.redeemBy.updateValueAndValidity({ emitEvent: false }),
    );
    // A chosen item brings the access terms of its price.
    this.form.controls.target.valueChanges.subscribe(() => {
      const terms = this.chosen()?.access;
      if (terms) this.applyTerms(terms);
    });
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    const [kind, id] = v.target.split(':') as ['COURSE' | 'BOOK', string];
    const access: AccessTerms =
      v.kind === 'UNTIL_DATE'
        ? { kind: 'UNTIL_DATE', until: v.until }
        : v.kind === 'DAYS'
          ? { kind: 'DAYS', days: Number(v.days) }
          : { kind: 'FOREVER' };
    let batch: CodeBatch | undefined;
    const ok = await this.state.submit(async () => {
      batch = await this.api.create({
        target: { kind, id },
        count: Number(v.count),
        label: v.label.trim(),
        access,
        redeemBy: v.limited ? v.redeemBy : null,
      });
    });
    if (ok && batch) this.created.emit(batch);
  }

  private applyTerms(terms: AccessTerms): void {
    this.form.controls.kind.setValue(terms.kind);
    if (terms.kind === 'UNTIL_DATE') this.form.controls.until.setValue(terms.until);
    if (terms.kind === 'DAYS') this.form.controls.days.setValue(String(terms.days));
  }

  /** The end of the current school year when it is still ahead. */
  private yearEnd(): string {
    const end = this.taxonomy.currentYearEnd();
    return end && end >= cairoToday() ? end : '';
  }
}
