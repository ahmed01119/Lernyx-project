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
import type { CourseAccess, PublicPrice, SaleTarget, StudentPayment } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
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
  imports: [RouterLink, TranslocoPipe, Button, Icon, PaymentChip],
  host: { class: 'flex flex-col gap-2', '[class.hidden]': '!offered()' },
  template: `
    @if (offered()) {
      @if (receipt(); as p) {
        <a
          [routerLink]="path()"
          class="flex items-center justify-between gap-2 rounded-row bg-row px-3.5 py-3 text-caption font-medium text-fg no-underline hover:brightness-95"
        >
          {{ 'payments.yourReceipt' | transloco }}
          <app-payment-chip [state]="p.state" />
        </a>
      } @else {
        <a appButton [variant]="held() ? 'outline' : 'accent'" [routerLink]="path()">
          <app-icon name="receipt" [size]="16" />{{
            (held() ? 'payments.renew' : 'payments.pay') | transloco
          }}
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
    if (held.endsOn === null) return false;
    return price.access.kind !== 'UNTIL_DATE' || price.access.until > held.endsOn;
  });

  constructor() {
    // In the browser only: the server renders the page for everyone.
    effect(() => {
      const [slug, kind, id] = [this.slug(), this.kind(), this.targetId()];
      const ask = this.offered() && this.auth.status() === 'authenticated';
      untracked(() => {
        if (!ask) {
          this.receipt.set(null);
          return;
        }
        this.api.checkout(slug, { kind, id }).then(
          ({ latest }) =>
            this.receipt.set(
              latest?.state === 'PENDING' || latest?.state === 'REJECTED' ? latest : null,
            ),
          // Not knowing only means the plain link shows.
          () => this.receipt.set(null),
        );
      });
    });
  }
}
