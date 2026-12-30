import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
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
  type AccessTerms,
  cairoToday,
  PRICE_MAX_PIASTERS,
  PRICE_MIN_PIASTERS,
  type Pricing,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { SkeletonRows } from '../../shared/ui/states';
import { FormState } from '../auth/form-helpers';
import { GiftField } from './gift-field';
import {
  InstallmentFields,
  installmentControls,
  installmentTerms,
  installmentValues,
} from './installment-fields';
import { wholeBetween } from './number-check';
import { LxAccessPipe, LxMoneyPipe, LxOfferPipe } from './price-text';
import { type PriceOwner, PricingApi } from './pricing.api';

/** Checks a control only while the chosen access kind uses it. */
export const whenKind =
  (kind: AccessKind, check: (value: string) => string | null): ValidatorFn =>
  (c: AbstractControl) => {
    const chosen = c.parent?.get('kind')?.value as AccessKind | undefined;
    if (chosen !== kind) return null;
    const code = check(String(c.value ?? '').trim());
    return code ? { code } : null;
  };

/** A price in whole pounds. */
export const pounds: ValidatorFn = (c) => {
  const code = wholeBetween(
    String(c.value ?? '').trim(),
    PRICE_MIN_PIASTERS / 100,
    PRICE_MAX_PIASTERS / 100,
  );
  return code ? { code } : null;
};

/**
 * A course's or book's price and how long buyers keep access (M2.1, D29). Anyone who sees the item
 * sees the card; changing it needs `commerce.price.edit`. Visitors see the price once the item is
 * published.
 */
@Component({
  selector: 'app-price-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    Icon,
    Segmented,
    SkeletonRows,
    LxMoneyPipe,
    LxAccessPipe,
    LxOfferPipe,
    InstallmentFields,
    GiftField,
  ],
  template: `
    <section
      class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
      [attr.aria-label]="'pricing.title' | transloco"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'pricing.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">
            {{ 'pricing.hint.' + owner().kind | transloco }}
          </p>
        </div>
        @if (!editing() && pricing()?.onSale && canEdit()) {
          <div class="flex flex-wrap items-center gap-2">
            <button appButton type="button" variant="outline" size="sm" (click)="startEditing()">
              <app-icon name="pencil" [size]="15" />{{ 'pricing.edit' | transloco }}
            </button>
            @if (confirmingRemove()) {
              <span class="flex items-center gap-2 rounded-full bg-accent-soft py-1 ps-3 pe-1">
                <span class="text-caption text-accent-text">{{
                  'pricing.removeConfirm' | transloco
                }}</span>
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="removing()"
                  (click)="remove()"
                >
                  {{ 'pricing.remove' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="confirmingRemove.set(false)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </span>
            } @else {
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                (click)="confirmingRemove.set(true)"
              >
                {{ 'pricing.remove' | transloco }}
              </button>
            }
          </div>
        }
      </div>

      @if (loadError(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (loading()) {
        <app-skeleton-rows [rows]="2" />
      } @else if (editing()) {
        <form
          [formGroup]="form"
          (ngSubmit)="save()"
          class="flex flex-col gap-4"
          [class.lx-shake]="state.shake()"
          novalidate
        >
          @if (state.error(); as error) {
            <app-alert>{{ error.messageKey | transloco }}</app-alert>
          }
          <app-field
            for="price-pounds"
            [label]="'pricing.priceLabel' | transloco"
            [hint]="'pricing.priceHint' | transloco"
            [error]="state.field('pounds') ?? state.field('pricePiasters')"
          >
            <input
              class="lx-input num max-w-48"
              id="price-pounds"
              type="number"
              inputmode="numeric"
              min="1"
              step="1"
              formControlName="pounds"
              [attr.aria-invalid]="!!(state.field('pounds') ?? state.field('pricePiasters'))"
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
                for="price-until"
                [label]="'pricing.untilLabel' | transloco"
                [hint]="'pricing.untilHint' | transloco"
                [error]="state.field('until') ?? state.field('access.until')"
              >
                <input
                  class="lx-input num max-w-56"
                  id="price-until"
                  type="date"
                  [min]="today"
                  formControlName="until"
                  [attr.aria-invalid]="!!(state.field('until') ?? state.field('access.until'))"
                />
              </app-field>
            }
            @case ('DAYS') {
              <app-field
                for="price-days"
                [label]="'pricing.daysLabel' | transloco"
                [hint]="'pricing.daysHint' | transloco"
                [error]="state.field('days') ?? state.field('access.days')"
              >
                <input
                  class="lx-input num max-w-32"
                  id="price-days"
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

          <app-installment-fields name="price" [form]="form" [state]="state" />
          <app-gift-field [form]="form" />

          <div class="flex flex-wrap gap-2">
            <button appButton type="submit" variant="accent" [loading]="state.busy()">
              {{ 'common.save' | transloco }}
            </button>
            <button appButton type="button" variant="ghost" (click)="editing.set(false)">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        </form>
      } @else if (pricing(); as p) {
        @if (p.onSale) {
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <strong class="num text-title font-semibold">{{ p.pricePiasters | lxMoney }}</strong>
            <span class="text-body text-muted">{{ p.access | lxAccess }}</span>
          </div>
          @if (p.installments; as terms) {
            <p class="num m-0 text-caption">{{ terms | lxOffer: p.pricePiasters }}</p>
          }
          @if (p.giftable) {
            <p class="m-0 text-caption">{{ 'gifts.allowed' | transloco }}</p>
          }
        } @else {
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-row bg-row p-3">
            <span class="text-caption text-muted">{{
              'pricing.offSale' | transloco: { price: (p.pricePiasters | lxMoney) }
            }}</span>
            @if (canEdit()) {
              <button appButton type="button" variant="outline" size="sm" (click)="startEditing()">
                {{ 'pricing.sellAgain' | transloco }}
              </button>
            }
          </div>
        }
      } @else {
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-row bg-row p-3">
          <span class="text-caption text-muted">{{ 'pricing.notForSale' | transloco }}</span>
          @if (canEdit()) {
            <button appButton type="button" variant="accent" size="sm" (click)="startEditing()">
              {{ 'pricing.setPrice' | transloco }}
            </button>
          }
        </div>
      }
    </section>
  `,
})
export class PriceCard {
  private readonly api = inject(PricingApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly taxonomy = inject(Taxonomy);

  readonly owner = input.required<PriceOwner>();
  readonly canEdit = input(false);

  protected readonly pricing = signal<Pricing | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly editing = signal(false);
  protected readonly confirmingRemove = signal(false);
  protected readonly removing = signal(false);
  protected readonly today = cairoToday();
  protected readonly daysMax = ACCESS_DAYS_MAX;

  protected readonly form = this.fb.group({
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

  constructor() {
    void this.taxonomy.load().catch(() => undefined);
    // The other fields' checks depend on the kind chosen.
    this.form.controls.kind.valueChanges.subscribe(() => {
      this.form.controls.until.updateValueAndValidity({ emitEvent: false });
      this.form.controls.days.updateValueAndValidity({ emitEvent: false });
    });
    effect(() => {
      const owner = this.owner();
      untracked(() => void this.load(owner));
    });
  }

  protected startEditing(): void {
    const p = this.pricing();
    const terms: AccessTerms = p?.access ?? { kind: 'UNTIL_DATE', until: this.defaultUntil() };
    this.form.reset({
      pounds: p ? String(p.pricePiasters / 100) : '',
      kind: terms.kind,
      until: terms.kind === 'UNTIL_DATE' ? terms.until : this.defaultUntil(),
      days: terms.kind === 'DAYS' ? String(terms.days) : '90',
      ...installmentValues(p?.installments ?? null),
      giftable: p?.giftable ?? false,
    });
    this.confirmingRemove.set(false);
    this.editing.set(true);
  }

  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    const access: AccessTerms =
      v.kind === 'UNTIL_DATE'
        ? { kind: 'UNTIL_DATE', until: v.until }
        : v.kind === 'DAYS'
          ? { kind: 'DAYS', days: Number(v.days) }
          : { kind: 'FOREVER' };
    const current = this.pricing();
    const ok = await this.state.submit(async () => {
      this.pricing.set(
        await this.api.set(this.owner(), {
          pricePiasters: Math.round(Number(v.pounds) * 100),
          access,
          installments: installmentTerms(v),
          giftable: v.giftable,
          version: current?.version,
        }),
      );
    });
    if (ok) this.editing.set(false);
  }

  protected async remove(): Promise<void> {
    const current = this.pricing();
    if (!current) return;
    this.removing.set(true);
    this.loadError.set(null);
    try {
      this.pricing.set(await this.api.remove(this.owner(), current.version));
      this.confirmingRemove.set(false);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
      // Someone else changed it: show what is there now.
      await this.load(this.owner(), false);
    } finally {
      this.removing.set(false);
    }
  }

  private async load(owner: PriceOwner, clearError = true): Promise<void> {
    this.loading.set(true);
    if (clearError) this.loadError.set(null);
    try {
      this.pricing.set(await this.api.get(owner));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** The end of the current academic year when it is still ahead, else nothing chosen. */
  private defaultUntil(): string {
    const end = this.taxonomy.currentYearEnd();
    return end && end >= cairoToday() ? end : '';
  }
}
