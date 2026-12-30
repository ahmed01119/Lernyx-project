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
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import {
  ACCESS_DAYS_MAX,
  type AccessKind,
  type AccessTarget,
  type AccessTargetOption,
  type AccessTerms,
  type Bundle,
  BUNDLE_DESCRIPTION_MAX,
  BUNDLE_ITEMS_MAX,
  BUNDLE_ITEMS_MIN,
  BUNDLE_TITLE_MAX,
  cairoToday,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState, minLength, required } from '../auth/form-helpers';
import { GiftField } from '../commerce/gift-field';
import {
  InstallmentFields,
  installmentControls,
  installmentTerms,
  installmentValues,
} from '../commerce/installment-fields';
import { wholeBetween } from '../commerce/number-check';
import { pounds, whenKind } from '../commerce/price-card';
import { BundlesApi } from './bundles.api';

/**
 * Makes a bundle (M8.2) or changes one: its name, what is in it, one price and one access rule.
 * Changes apply to receipts sent afterwards only.
 */
@Component({
  selector: 'app-bundle-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    Segmented,
    InstallmentFields,
    GiftField,
  ],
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
      <app-field
        for="bundle-title"
        [label]="'bundles.form.title' | transloco"
        [error]="state.field('title')"
      >
        <input
          class="lx-input"
          id="bundle-title"
          formControlName="title"
          autocomplete="off"
          [maxlength]="titleMax"
          [attr.aria-invalid]="!!state.field('title')"
        />
      </app-field>
      <app-field
        for="bundle-description"
        [label]="'bundles.form.description' | transloco"
        [optional]="true"
        [error]="state.field('description')"
      >
        <textarea
          class="lx-input min-h-20 py-2.5"
          id="bundle-description"
          rows="2"
          formControlName="description"
          [maxlength]="descriptionMax"
          [attr.aria-invalid]="!!state.field('description')"
        ></textarea>
      </app-field>

      <fieldset class="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-caption font-medium">
          {{ 'bundles.form.items' | transloco }}
        </legend>
        @if (options().length < min) {
          <p class="m-0 rounded-row bg-row p-3 text-caption text-muted">
            {{ 'bundles.form.tooFewToSell' | transloco }}
          </p>
        } @else {
          <ul
            class="m-0 flex max-h-72 list-none flex-col gap-1 overflow-y-auto rounded-row bg-row p-2"
          >
            @for (t of options(); track t.id) {
              <li>
                <label
                  class="flex cursor-pointer items-center gap-2.5 rounded-row px-2 py-2 text-body hover:bg-card"
                >
                  <input
                    type="checkbox"
                    class="lx-checkbox flex-none"
                    [checked]="isIn(t)"
                    (change)="toggle(t)"
                  />
                  <span class="min-w-0 flex-1 break-words"
                    ><bdi>{{ t.title }}</bdi></span
                  >
                  <span class="flex-none text-tag text-muted">{{
                    'students.kind.' + t.kind | transloco
                  }}</span>
                </label>
              </li>
            }
          </ul>
        }
        @if (itemsError(); as code) {
          <span role="alert" class="text-caption text-accent-text">{{
            'bundles.form.' + code | transloco: { min, max }
          }}</span>
        } @else {
          <span class="num text-caption text-muted">{{
            'bundles.form.itemsHint' | transloco: { n: chosen().length }
          }}</span>
        }
      </fieldset>

      <app-field
        for="bundle-pounds"
        [label]="'bundles.form.pounds' | transloco"
        [hint]="'pricing.priceHint' | transloco"
        [error]="state.field('pounds') ?? state.field('pricePiasters')"
      >
        <input
          class="lx-input num max-w-48"
          id="bundle-pounds"
          type="number"
          inputmode="numeric"
          min="1"
          step="1"
          formControlName="pounds"
          [attr.aria-invalid]="!!state.field('pounds')"
        />
      </app-field>
      <div class="flex flex-col gap-2">
        <span class="text-caption font-medium">{{ 'pricing.accessLabel' | transloco }}</span>
        <app-segmented
          [options]="kinds()"
          [value]="kind()"
          [label]="'pricing.accessLabel' | transloco"
          (valueChange)="form.controls.kind.setValue($event)"
        />
      </div>
      @switch (kind()) {
        @case ('UNTIL_DATE') {
          <app-field
            for="bundle-until"
            [label]="'pricing.untilLabel' | transloco"
            [hint]="'pricing.untilHint' | transloco"
            [error]="state.field('until') ?? state.field('access.until')"
          >
            <input
              class="lx-input num max-w-56"
              id="bundle-until"
              type="date"
              [min]="today"
              formControlName="until"
              [attr.aria-invalid]="!!(state.field('until') ?? state.field('access.until'))"
            />
          </app-field>
        }
        @case ('DAYS') {
          <app-field
            for="bundle-days"
            [label]="'pricing.daysLabel' | transloco"
            [hint]="'pricing.daysHint' | transloco"
            [error]="state.field('days') ?? state.field('access.days')"
          >
            <input
              class="lx-input num max-w-32"
              id="bundle-days"
              type="number"
              inputmode="numeric"
              min="1"
              [max]="daysMax"
              step="1"
              formControlName="days"
              [attr.aria-invalid]="!!state.field('days')"
            />
          </app-field>
        }
        @default {
          <p class="m-0 text-caption text-muted">{{ 'pricing.foreverHint' | transloco }}</p>
        }
      }
      <app-installment-fields name="bundle" [form]="form" [state]="state" />
      <app-gift-field [form]="form" />
      @if (bundle()) {
        <p class="m-0 text-caption text-muted">{{ 'bundles.form.changeHint' | transloco }}</p>
      }

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ (bundle() ? 'common.save' : 'bundles.form.submit') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class BundleForm implements OnInit {
  private readonly api = inject(BundlesApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly taxonomy = inject(Taxonomy);

  /** The bundle to change; null makes a new one. */
  readonly bundle = input<Bundle | null>(null);
  readonly targets = input.required<AccessTargetOption[]>();
  readonly saved = output<Bundle[]>();
  readonly cancelled = output();

  protected readonly today = cairoToday();
  protected readonly titleMax = BUNDLE_TITLE_MAX;
  protected readonly descriptionMax = BUNDLE_DESCRIPTION_MAX;
  protected readonly daysMax = ACCESS_DAYS_MAX;
  protected readonly min = BUNDLE_ITEMS_MIN;
  protected readonly max = BUNDLE_ITEMS_MAX;

  protected readonly form = this.fb.group({
    title: ['', [required, minLength(3)]],
    description: [''],
    pounds: ['', pounds],
    kind: this.fb.control<AccessKind>('UNTIL_DATE'),
    until: [
      '',
      whenKind('UNTIL_DATE', (v) => (!v ? 'REQUIRED' : v < cairoToday() ? 'PAST' : null)),
    ],
    days: ['90', whenKind('DAYS', (v) => wholeBetween(v, 1, ACCESS_DAYS_MAX))],
    ...installmentControls(),
    giftable: [false],
  });
  protected readonly state = new FormState(this.form);
  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  protected readonly kinds = computed<SegmentOption<AccessKind>[]>(() => {
    this.language.lang();
    return (['UNTIL_DATE', 'DAYS', 'FOREVER'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`pricing.kind.${value}`),
    }));
  });

  /** What is in the bundle, in the order chosen, which is how students see it. */
  protected readonly chosen = signal<AccessTarget[]>([]);
  private readonly tried = signal(false);
  protected readonly itemsError = computed(() => {
    if (!this.tried()) return null;
    const n = this.chosen().length;
    return n < this.min ? 'tooFew' : n > this.max ? 'tooMany' : null;
  });
  /** What can be chosen, with what is in the bundle already even if it was deleted since. */
  protected readonly options = computed<(AccessTarget & { title: string })[]>(() => {
    const targets = this.targets();
    const known = new Set(targets.map((t) => t.id));
    return [...(this.bundle()?.items.filter((i) => !known.has(i.id)) ?? []), ...targets];
  });

  constructor() {
    this.form.controls.kind.valueChanges.subscribe(() => {
      this.form.controls.until.updateValueAndValidity({ emitEvent: false });
      this.form.controls.days.updateValueAndValidity({ emitEvent: false });
    });
  }

  ngOnInit(): void {
    const b = this.bundle();
    if (b) {
      this.chosen.set(b.items.map(({ kind, id }) => ({ kind, id })));
      this.form.patchValue({
        title: b.title,
        description: b.description ?? '',
        pounds: String(b.pricePiasters / 100),
        kind: b.access.kind,
        until: b.access.kind === 'UNTIL_DATE' ? b.access.until : '',
        days: b.access.kind === 'DAYS' ? String(b.access.days) : '90',
        ...installmentValues(b.installments),
        giftable: b.giftable,
      });
      return;
    }
    void this.suggestUntil();
  }

  /** A new one starts from the end of the current school year, as a single price does. */
  private async suggestUntil(): Promise<void> {
    await this.taxonomy.load().catch(() => undefined);
    const end = this.taxonomy.currentYearEnd();
    const { until } = this.form.controls;
    if (end && end >= this.today && !until.value) until.setValue(end);
  }

  protected isIn(t: AccessTarget): boolean {
    return this.chosen().some((c) => c.id === t.id);
  }

  protected toggle({ kind, id }: AccessTarget): void {
    this.chosen.update((list) =>
      list.some((c) => c.id === id) ? list.filter((c) => c.id !== id) : [...list, { kind, id }],
    );
  }

  protected async submit(): Promise<void> {
    this.tried.set(true);
    if (this.itemsError()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const access: AccessTerms =
      v.kind === 'UNTIL_DATE'
        ? { kind: 'UNTIL_DATE', until: v.until }
        : v.kind === 'DAYS'
          ? { kind: 'DAYS', days: Number(v.days) }
          : { kind: 'FOREVER' };
    const fields = {
      title: v.title.trim(),
      description: v.description.trim() || null,
      items: this.chosen(),
      pricePiasters: Math.round(Number(v.pounds) * 100),
      access,
      installments: installmentTerms(v),
      giftable: v.giftable,
    };
    const bundle = this.bundle();
    let list: Bundle[] | undefined;
    const ok = await this.state.submit(async () => {
      list = bundle ? await this.api.save(bundle, fields) : await this.api.create(fields);
    });
    if (ok && list) this.saved.emit(list);
  }
}
