import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { ReceiptItem } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxMoneyPipe, LxPartPipe } from '../commerce/price-text';
import { PaymentChip } from '../payments/payment-chip';
import { ReceiptsApi } from './receipts.api';

type View = 'waiting' | 'answered';

/**
 * Transfer receipts to review (M2.3): waiting ones oldest first, answered ones newest first. The
 * owner is asked for a transfer account first, since without one nobody can send a receipt.
 */
@Component({
  selector: 'app-receipts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    LxPartPipe,
    Alert,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PaymentChip,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'receipts.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'receipts.subtitle' | transloco }}</p>
        </div>
        @if (canManage) {
          <a
            appButton
            [variant]="noAccount() ? 'accent' : 'outline'"
            routerLink="accounts"
            [relativeTo]="route"
          >
            <app-icon name="wallet" [size]="18" />{{ 'receipts.accounts.title' | transloco }}
          </a>
        }
      </div>

      @if (noAccount()) {
        <app-alert tone="info">{{ 'receipts.noAccount' | transloco }}</app-alert>
      }
      @if (limit(); as u) {
        <app-alert [tone]="u.level === 'AT_LIMIT' ? 'error' : 'info'">
          <span class="num">{{
            'receipts.limit.' + u.level | transloco: { used: u.used, limit: u.limit }
          }}</span>
        </app-alert>
      }

      <app-segmented
        class="w-full max-w-sm"
        [options]="views()"
        [value]="view()"
        [label]="'receipts.title' | transloco"
        (valueChange)="show($event)"
      />

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (items(); as list) {
        @if (list.length) {
          <ul class="m-0 flex list-none flex-col gap-2 rounded-card bg-card p-3 shadow-card">
            @for (r of list; track r.id; let i = $index) {
              <li class="lx-rise" [style.--i]="i">
                <a
                  [routerLink]="[r.id]"
                  [relativeTo]="route"
                  class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-row bg-row px-4 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
                >
                  <span class="flex min-w-44 flex-1 flex-col">
                    <strong class="font-medium"
                      ><bdi>{{ r.student.fullName }}</bdi></strong
                    >
                    <span class="text-caption text-muted">
                      <bdi>{{ r.target.title }}</bdi>
                      @if (r.installment; as part) {
                        <span class="num"> · {{ part | lxPart }}</span>
                      }
                      @if (r.gift) {
                        <span> · {{ 'gifts.label' | transloco }}</span>
                      }
                    </span>
                  </span>
                  <span class="flex flex-col items-end">
                    <strong class="num font-semibold">{{ r.pricePiasters | lxMoney }}</strong>
                    <span class="num text-tag text-muted"
                      >{{ 'payments.method.' + r.method | transloco }} ·
                      {{ r.reviewedAt ?? r.createdAt | lxDate: moment }}</span
                    >
                  </span>
                  @if (r.state !== 'PENDING') {
                    <app-payment-chip [state]="r.state" />
                  }
                </a>
              </li>
            }
          </ul>
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="receipt"
              [title]="'receipts.empty.' + view() + '.title' | transloco"
              [body]="'receipts.empty.' + view() + '.body' | transloco"
            />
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
export class ReceiptsPage implements OnInit {
  private readonly api = inject(ReceiptsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly route = inject(ActivatedRoute);
  protected readonly canManage = inject(WorkspaceContext).can('commerce.transfer_account.manage');

  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly view = signal<View>('waiting');
  protected readonly items = signal<ReceiptItem[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** The owner has no open account yet. */
  protected readonly noAccount = signal(false);

  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    const pending = this.api.summary()?.pending;
    const waiting = this.transloco.translate('receipts.view.waiting');
    return [
      { value: 'waiting', label: pending ? `${waiting} (${pending})` : waiting },
      { value: 'answered', label: this.transloco.translate('receipts.view.answered') },
    ];
  });
  /** The plan's students once they need attention, as on the codes page. */
  protected readonly limit = computed(() => {
    const u = this.api.summary()?.students;
    return u && u.limit > 0 && u.level !== 'OK' ? u : null;
  });

  ngOnInit(): void {
    void this.load();
    void this.api.refreshSummary();
    if (this.canManage) {
      this.api.accounts().then(
        (accounts) => this.noAccount.set(!accounts.some((a) => a.active)),
        () => undefined,
      );
    }
  }

  protected show(view: View): void {
    this.view.set(view);
    void this.load();
  }

  protected async load(): Promise<void> {
    const view = this.view();
    this.items.set(null);
    this.loadError.set(null);
    try {
      const items = await this.api.list(view);
      if (view === this.view()) this.items.set(items);
    } catch (e) {
      if (view === this.view()) this.loadError.set(toApiError(e).messageKey);
    }
  }
}
