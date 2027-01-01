import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { AccessTargetOption, Bundle } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxAccessPipe, LxMoneyPipe, LxOfferPipe } from '../commerce/price-text';
import { BundleForm } from './bundle-form';
import { BundlesApi } from './bundles.api';

/** Bundles (M8.2): courses and books sold together at one price. `commerce.product.manage`. */
@Component({
  selector: 'app-bundles-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxNumberPipe,
    LxMoneyPipe,
    LxAccessPipe,
    LxOfferPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    BundleForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'bundles.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'bundles.subtitle' | transloco }}</p>
        </div>
        @if (bundles()?.length && !adding()) {
          <button appButton type="button" variant="accent" (click)="openForm(null)">
            <app-icon name="plus" [size]="18" />{{ 'bundles.add' | transloco }}
          </button>
        }
      </div>

      @if (error(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }
      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'bundles.add' | transloco }}</h2>
          @if (targets(); as list) {
            <app-bundle-form
              [targets]="list"
              (saved)="saved($event)"
              (cancelled)="adding.set(false)"
            />
          } @else {
            <app-skeleton-rows [rows]="4" />
          }
        </section>
      }

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (bundles(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-2">
            @for (b of list; track b.id; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [class.md:col-span-2]="editing() === b.id"
                [style.--i]="i"
              >
                <div class="flex items-start justify-between gap-3">
                  <strong class="min-w-0 text-heading font-semibold break-words"
                    ><bdi>{{ b.title }}</bdi></strong
                  >
                  <span
                    class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                    [class]="
                      b.state === 'ON_SALE'
                        ? 'bg-positive-soft text-positive-text'
                        : b.state === 'STOPPED'
                          ? 'bg-row text-muted'
                          : 'bg-accent-soft text-accent-text'
                    "
                    >{{ 'bundles.state.' + b.state | transloco }}</span
                  >
                </div>

                @if (editing() === b.id) {
                  @if (targets(); as options) {
                    <app-bundle-form
                      [bundle]="b"
                      [targets]="options"
                      (saved)="saved($event)"
                      (cancelled)="editing.set(null)"
                    />
                  } @else {
                    <app-skeleton-rows [rows]="4" />
                  }
                } @else {
                  <div class="flex flex-col">
                    <span class="num flex flex-wrap items-baseline gap-2">
                      <strong class="text-title font-semibold">{{
                        b.pricePiasters | lxMoney
                      }}</strong>
                      @if (b.separatePiasters !== null) {
                        <span class="text-caption text-muted">{{
                          'bundles.separately'
                            | transloco: { amount: (b.separatePiasters | lxMoney) }
                        }}</span>
                      }
                    </span>
                    <span class="num text-caption text-muted">{{ b.access | lxAccess }}</span>
                    @if (b.installments; as terms) {
                      <span class="num text-caption">{{ terms | lxOffer: b.pricePiasters }}</span>
                    }
                    @if (b.giftable) {
                      <span class="text-caption">{{ 'gifts.allowed' | transloco }}</span>
                    }
                  </div>
                  @if (
                    b.separatePiasters !== null &&
                    b.pricePiasters >= b.separatePiasters &&
                    b.state === 'ON_SALE'
                  ) {
                    <p class="m-0 text-caption text-accent-text">
                      {{ 'bundles.notCheaper' | transloco }}
                    </p>
                  }
                  <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                    @for (item of b.items; track item.id) {
                      <li class="flex items-center gap-2 text-body">
                        <app-icon
                          [name]="item.kind === 'COURSE' ? 'layers' : 'book'"
                          [size]="15"
                          class="flex-none text-muted"
                        />
                        <span class="min-w-0 flex-1 break-words"
                          ><bdi>{{ item.title }}</bdi></span
                        >
                        @if (!item.live) {
                          <span class="flex-none text-tag text-accent-text">{{
                            'bundles.notLive' | transloco
                          }}</span>
                        }
                      </li>
                    }
                  </ul>
                  @if (b.state === 'INCOMPLETE' || b.state === 'ENDED') {
                    <p class="m-0 text-caption text-muted">
                      {{ 'bundles.hidden.' + b.state | transloco }}
                    </p>
                  }
                  <p class="num m-0 text-caption text-muted">
                    {{ 'bundles.sold' | transloco: { n: (b.sold | lxNumber) } }}
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      (click)="openForm(b)"
                    >
                      <app-icon name="pencil" [size]="15" />{{ 'bundles.edit' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [loading]="toggling() === b.id"
                      (click)="toggle(b)"
                    >
                      {{ (b.onSale ? 'bundles.stop' : 'bundles.start') | transloco }}
                    </button>
                  </div>
                }
              </li>
            }
          </ul>
        } @else if (!adding()) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="archive"
              [title]="'bundles.emptyTitle' | transloco"
              [body]="'bundles.emptyBody' | transloco"
            >
              <button
                appButton
                type="button"
                variant="accent"
                class="mt-2"
                (click)="openForm(null)"
              >
                <app-icon name="plus" [size]="18" />{{ 'bundles.add' | transloco }}
              </button>
            </app-empty-state>
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class BundlesPage {
  private readonly api = inject(BundlesApi);

  protected readonly bundles = signal<Bundle[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** What opening the form or stopping a bundle ran into. */
  protected readonly error = signal<string | null>(null);
  protected readonly targets = signal<AccessTargetOption[] | null>(null);
  protected readonly adding = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly toggling = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.bundles.set(await this.api.list());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  /** The form for a new bundle, or for changing `b`. */
  protected async openForm(b: Bundle | null): Promise<void> {
    this.adding.set(!b);
    this.editing.set(b?.id ?? null);
    this.error.set(null);
    if (this.targets()) return;
    try {
      this.targets.set(await this.api.targets());
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
      this.adding.set(false);
      this.editing.set(null);
    }
  }

  protected saved(list: Bundle[]): void {
    this.bundles.set(list);
    this.adding.set(false);
    this.editing.set(null);
  }

  protected async toggle(b: Bundle): Promise<void> {
    this.toggling.set(b.id);
    this.error.set(null);
    try {
      this.bundles.set(await this.api.save(b, { onSale: !b.onSale }));
    } catch (e) {
      const error = toApiError(e);
      this.error.set(
        error.fieldCode('access.until') === 'PAST'
          ? 'bundles.dayPassed'
          : error.fieldCode('installments.everyDays')
            ? 'installments.doesNotFit'
            : error.messageKey,
      );
      await this.load();
    }
    this.toggling.set(null);
  }
}
