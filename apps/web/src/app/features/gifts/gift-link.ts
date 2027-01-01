import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PublicPrice, SaleTarget } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { PlatformContext } from '../../core/platform/platform-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { TARGET_PART } from '../payments/payments.api';

/** "Buy it as a gift" on a course, book or bundle page (M8.4), where the teacher allows it. */
@Component({
  selector: 'app-gift-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Button, Icon],
  host: { class: 'flex flex-col', '[class.hidden]': '!offered()' },
  template: `
    @if (offered()) {
      <a appButton variant="outline" [routerLink]="path()" [queryParams]="{ gift: 'true' }">
        <app-icon name="gift" [size]="16" />{{ 'gifts.buy' | transloco }}
      </a>
    }
  `,
})
export class GiftLink {
  private readonly auth = inject(AuthService);
  private readonly platform = inject(PlatformContext);

  readonly slug = input.required<string>();
  readonly kind = input.required<SaleTarget['kind']>();
  readonly targetId = input.required<string>();
  readonly price = input.required<PublicPrice | null>();
  readonly transfer = input.required<boolean>();

  protected readonly offered = computed(() => this.transfer() && !!this.price()?.giftable);
  protected readonly path = computed(() => {
    const roles = this.auth.user()?.roles ?? [];
    // A parent pays from their own area, which only Lernova has.
    const parent = roles.includes('PARENT') && !roles.includes('STUDENT') && !this.platform.brand();
    return [
      parent ? '/family/pay' : '/learn/pay',
      this.slug(),
      TARGET_PART[this.kind()],
      this.targetId(),
    ];
  });
}
