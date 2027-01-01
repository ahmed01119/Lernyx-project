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
import { RouterLink } from '@angular/router';
import {
  cairoToday,
  type CourseAccess,
  type PaymentInstallment,
  type PublicPrice,
  type SaleTarget,
  type StudentPayment,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { LxPartPipe } from '../commerce/price-text';
import { PaymentChip } from './payment-chip';
import { PaymentsApi, TARGET_PART } from './payments.api';

/**
 * "Pay by transfer" on a course, book or bundle page (M2.3), shown when the teacher takes transfers. A
 * student with a receipt already sent sees where it stands; one who holds the course is offered
 * more time only when the price would add some.
 */
@Component({
  selector: 'app-pay-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Button, Icon, PaymentChip, LxPartPipe],
  host: { class: 'flex flex-col gap-2', '[class.hidden]': '!offered() && !part()' },
  template: `
    @if (offered() || part()) {
      @if (receipt(); as p) {
        <a
          [routerLink]="path()"
          class="flex items-center justify-between gap-2 rounded-row bg-row px-3.5 py-3 text-caption font-medium text-fg no-underline hover:brightness-95"
        >
          {{ 'payments.yourReceipt' | transloco }}
          <app-payment-chip [state]="p.state" />
        </a>
      } @else {
        <a appButton [variant]="held() && !late() ? 'outline' : 'accent'" [routerLink]="path()">
          <app-icon name="receipt" [size]="16" />{{
            (part()
              ? 'installments.pay'
              : held()?.newEdition
                ? 'payments.newEdition'
                : held()
                  ? 'payments.renew'
                  : 'payments.pay'
            ) | transloco
          }}
          {{ part() | lxPart }}
        </a>
      }
    }
  `,
})
export class PayLink {
  private readonly api = inject(PaymentsApi);
  private readonly auth = inject(AuthService);

  readonly slug = input.required<string>();
  readonly kind = input.required<SaleTarget['kind']>();
  readonly targetId = input.required<string>();
  readonly price = input.required<PublicPrice | null>();
  readonly transfer = input.required<boolean>();
  readonly held = input<CourseAccess | null>(null);

  /** The last receipt while it needs the student's eye: waiting, or refused. */
  protected readonly receipt = signal<StudentPayment | null>(null);
  /** The next part of a price being paid (M8.3), whatever the teacher sells now. */
  protected readonly part = signal<PaymentInstallment | null>(null);
  protected readonly late = signal(false);
  protected readonly path = computed(() => [
    '/learn/pay',
    this.slug(),
    TARGET_PART[this.kind()],
    this.targetId(),
  ]);
  protected readonly offered = computed(() => {
    const price = this.price();
    if (!this.transfer() || !price) return false;
    const held = this.held();
    if (!held) return true;
    if (held.newEdition) {
      return price.access.kind !== 'UNTIL_DATE' || price.access.until >= cairoToday();
    }
    if (held.endsOn === null) return false;
    return price.access.kind !== 'UNTIL_DATE' || price.access.until > held.endsOn;
  });

  constructor() {
    // In the browser only: the server renders the page for everyone.
    effect(() => {
      const [slug, kind, id] = [this.slug(), this.kind(), this.targetId()];
      // Access with an end may be a price paid in parts, even one no longer offered.
      const ask =
        (this.offered() || !!this.held()?.endsOn) && this.auth.status() === 'authenticated';
      untracked(() => {
        if (!ask) {
          this.receipt.set(null);
          this.part.set(null);
          return;
        }
        this.api.checkout(slug, { kind, id }).then(
          ({ latest, plan, state }) => {
            const next = state === 'OPEN' ? plan?.next : null;
            this.part.set(next ? { no: next.no, count: plan!.parts.length } : null);
            this.late.set(!!plan?.late);
            this.receipt.set(
              latest?.state === 'PENDING' || latest?.state === 'REJECTED' ? latest : null,
            );
          },
          // Not knowing only means the plain link shows.
          () => {
            this.receipt.set(null);
            this.part.set(null);
          },
        );
      });
    });
  }
}
