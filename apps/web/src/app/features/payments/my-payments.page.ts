import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import type { StudentInstallmentPlan, StudentPayment } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { InstallmentPlanCard } from '../installments/installment-plan-card';
import { InstallmentsApi } from '../installments/installments.api';
import { PaymentCard } from './payment-card';
import { PaymentsApi } from './payments.api';

/**
 * A student's payments by transfer with every teacher (M2.3), /learn/payments; and a parent's, which
 * are gifts (M8.4), /family/payments.
 */
@Component({
  selector: 'app-my-payments-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, EmptyState, ErrorState, SkeletonRows, PaymentCard, InstallmentPlanCard],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'payments.mine' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">
          {{ (area() === 'family' ? 'gifts.familyHint' : 'payments.mineHint') | transloco }}
        </p>
      </div>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (payments(); as list) {
        @if (plans().length) {
          <!-- Prices being paid in parts (M8.3) -->
          <h2 class="m-0 text-heading font-semibold">{{ 'installments.mine' | transloco }}</h2>
          <ul class="m-0 grid list-none items-start gap-4 p-0 lg:grid-cols-2">
            @for (p of plans(); track p.id) {
              <li><app-installment-plan-card [plan]="p" /></li>
            }
          </ul>
          <h2 class="m-0 text-heading font-semibold">{{ 'installments.receipts' | transloco }}</h2>
        }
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
              [body]="
                (area() === 'family' ? 'gifts.familyEmpty' : 'payments.emptyBody') | transloco
              "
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
  private readonly installments = inject(InstallmentsApi);
  /** From the route. */
  readonly area = input<'learn' | 'family'>('learn');
  protected readonly payments = signal<StudentPayment[] | null>(null);
  protected readonly plans = signal<StudentInstallmentPlan[]>([]);
  protected readonly loadError = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      const [payments, plans] = await Promise.all([this.api.mine(), this.installments.mine()]);
      this.plans.set(plans);
      this.payments.set(payments);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }
}
