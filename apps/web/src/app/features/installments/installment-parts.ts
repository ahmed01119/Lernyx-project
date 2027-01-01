import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { InstallmentPart } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';
import { LxMoneyPipe } from '../commerce/price-text';

/** A price's parts in order (M8.3): what each is, when it is due, and which are paid. */
@Component({
  selector: 'app-installment-parts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe, LxMoneyPipe, Icon],
  template: `
    <ol class="m-0 flex list-none flex-col gap-1 p-0">
      @for (p of parts(); track p.no) {
        <li
          class="flex items-center gap-3 rounded-row px-3 py-2 text-body"
          [class.bg-row]="p.no === nextNo()"
        >
          <span
            class="num flex size-6 flex-none items-center justify-center rounded-full text-tag font-semibold"
            [class]="
              p.paidAt
                ? 'bg-positive-soft text-positive-text'
                : p.no === nextNo()
                  ? late()
                    ? 'bg-accent text-on-accent'
                    : 'bg-ink text-on-ink'
                  : 'bg-row text-muted'
            "
          >
            @if (p.paidAt) {
              <app-icon name="check" [size]="14" />
            } @else {
              {{ p.no | lxNumber }}
            }
          </span>
          <strong class="num font-semibold">{{ p.amountPiasters | lxMoney }}</strong>
          <span
            class="num ms-auto text-end text-caption"
            [class]="late() && p.no === nextNo() ? 'text-accent-text' : 'text-muted'"
          >
            @if (p.paidAt) {
              {{ 'installments.paidOn' | transloco: { date: (p.paidAt | lxDate: moment) } }}
            } @else if (planned() && p.no === 1) {
              {{ 'installments.now' | transloco }}
            } @else {
              {{ 'installments.dueOn' | transloco: { date: (p.dueOn | lxDate: day) } }}
            }
          </span>
        </li>
      }
    </ol>
  `,
})
export class InstallmentParts {
  readonly parts = input.required<InstallmentPart[]>();
  /** The next one is past its day. */
  readonly late = input(false);
  /** Not started yet: the first is paid now. */
  readonly planned = input(false);
  /** Whether the next part is still asked for; off for a stopped plan. */
  readonly open = input(true);

  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly moment = { dateStyle: 'medium' } as const;
  protected readonly nextNo = computed(() =>
    this.open() ? this.parts().find((p) => !p.paidAt)?.no : undefined,
  );
}
