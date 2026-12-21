import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { StudentPayment } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PaymentCard } from './payment-card';
import { PaymentsApi } from './payments.api';

/** A student's payments by transfer with every teacher (M2.3), /learn/payments. */
@Component({
  selector: 'app-my-payments-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, EmptyState, ErrorState, SkeletonRows, PaymentCard],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'payments.mine' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'payments.mineHint' | transloco }}</p>
      </div>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (payments(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-4 p-0 lg:grid-cols-2">
            @for (p of list; track p.id; let i = $index) {
              <li class="lx-rise" [style.--i]="i">
                <app-payment-card [payment]="p" (changed)="load()" />
              </li>
            }
          </ul>
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="receipt"
              [title]="'payments.emptyTitle' | transloco"
              [body]="'payments.emptyBody' | transloco"
            />
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class MyPaymentsPage {
  private readonly api = inject(PaymentsApi);
  protected readonly payments = signal<StudentPayment[] | null>(null);
  protected readonly loadError = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.payments.set(await this.api.mine());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }
}
