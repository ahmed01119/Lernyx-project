import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { PaymentState } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

const TONES: Record<PaymentState, string> = {
  PENDING: 'bg-ink text-on-ink',
  APPROVED: 'bg-positive-soft text-positive',
  REJECTED: 'bg-accent-soft text-accent-text',
  CANCELLED: 'bg-row text-muted',
};

/** Where a payment by transfer stands (M2.3), for the student and the team. */
@Component({
  selector: 'app-payment-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'inline-flex flex-none' },
  template: `<span class="rounded-full px-2.5 py-0.5 text-tag font-medium" [class]="tone()">{{
    'payments.state.' + state() | transloco
  }}</span>`,
})
export class PaymentChip {
  readonly state = input.required<PaymentState>();
  protected readonly tone = computed(() => TONES[this.state()]);
}
