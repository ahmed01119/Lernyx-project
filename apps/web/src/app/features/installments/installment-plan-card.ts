import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StudentInstallmentPlan } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { LxMoneyPipe, LxPartPipe } from '../commerce/price-text';
import { TARGET_PART } from '../payments/payments.api';
import { InstallmentParts } from './installment-parts';

/** A student's plan (M8.3): what is paid, what is next, and when access stops without it. */
@Component({
  selector: 'app-installment-plan-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    LxPartPipe,
    Alert,
    Button,
    InstallmentParts,
  ],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6' },
  template: `
    @let p = plan();
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-col gap-0.5">
        <h2 class="m-0 text-heading font-semibold break-words">
          @if (link()) {
            <bdi>{{ p.target.title }}</bdi>
          } @else {
            {{ 'installments.yours' | transloco }}
          }
        </h2>
        @if (link()) {
          <span class="text-caption text-muted"
            ><bdi>{{ p.teacher.name }}</bdi></span
          >
        }
      </div>
      <span class="num flex-none text-caption text-muted">{{
        'installments.total' | transloco: { amount: (p.totalPiasters | lxMoney) }
      }}</span>
    </div>
    <app-installment-parts [parts]="p.parts" [late]="p.late" />
    @if (p.waiting) {
      <app-alert tone="info">{{ 'installments.receiptWaiting' | transloco }}</app-alert>
    } @else if (p.paused) {
      <app-alert>{{ 'installments.paused' | transloco }}</app-alert>
    } @else if (p.late) {
      <app-alert>{{
        'installments.lateUntil' | transloco: { date: (p.stopsOn | lxDate: day) }
      }}</app-alert>
    } @else {
      <p class="num m-0 text-caption text-muted">
        {{ 'installments.openUntil' | transloco: { date: (p.stopsOn | lxDate: day) } }}
      </p>
    }
    @if (link() && !p.waiting && p.next; as next) {
      <a
        appButton
        size="sm"
        class="self-start"
        [variant]="p.late ? 'accent' : 'outline'"
        [routerLink]="payPath()"
        >{{ 'installments.pay' | transloco }}
        {{ { no: next.no, count: p.parts.length } | lxPart }}</a
      >
    }
  `,
})
export class InstallmentPlanCard {
  readonly plan = input.required<StudentInstallmentPlan>();
  /** On the list of all plans: names what it is for, and links to paying it. */
  readonly link = input(true);

  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly payPath = computed(() => {
    const { teacher, target } = this.plan();
    return ['/learn/pay', teacher.slug, TARGET_PART[target.kind], target.id];
  });
}
