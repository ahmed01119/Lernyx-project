import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { RedeemResult } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { RedeemForm } from './redeem-form';

/**
 * Using an access code (M2.2b), /learn/redeem; printed cards link to /redeem?code=…, which leads
 * here. The code is filled in, never sent by itself, so it is not spent on the wrong account.
 */
@Component({
  selector: 'app-redeem-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, Button, Icon, RedeemForm],
  template: `
    <div class="mx-auto flex w-full max-w-[460px] flex-col gap-5 pt-2 sm:pt-8">
      @if (result(); as r) {
        <section
          role="status"
          class="flex animate-[lx-rise_320ms_var(--ease-lx)] flex-col items-center gap-3 rounded-card bg-card p-6 text-center shadow-card sm:p-8"
        >
          <span
            class="flex size-14 items-center justify-center rounded-full bg-positive-soft text-positive"
          >
            <app-icon name="unlock" [size]="24" />
          </span>
          <h1 class="m-0 text-title font-semibold">
            {{ (r.extended ? 'redeem.extended' : 'redeem.opened') | transloco }}
          </h1>
          <p class="m-0 flex flex-col gap-0.5">
            <strong class="text-heading font-semibold break-words"
              ><bdi>{{ r.target.title }}</bdi></strong
            >
            <span class="text-caption text-muted"
              ><bdi>{{ r.teacher.name }}</bdi></span
            >
          </p>
          <span
            class="num rounded-full bg-positive-soft px-3 py-1 text-caption font-medium text-positive"
          >
            @if (r.target.kind === 'BUNDLE') {
              {{ 'redeem.bundle' | transloco }}
            } @else if (r.endsOn) {
              {{ 'redeem.until' | transloco: { date: (r.endsOn | lxDate: day) } }}
            } @else {
              {{ 'pricing.access.FOREVER' | transloco }}
            }
          </span>
          @if (r.items.length) {
            <!-- A bundle given as a gift (M8.4) -->
            <ul class="m-0 flex w-full list-none flex-col gap-2 p-0 text-start">
              @for (i of r.items; track i.id) {
                <li class="flex flex-col rounded-row bg-row px-3.5 py-2.5">
                  <bdi class="font-medium break-words">{{ i.title }}</bdi>
                  <span class="num text-caption text-muted">{{
                    i.endsOn
                      ? ('redeem.until' | transloco: { date: (i.endsOn | lxDate: day) })
                      : ('pricing.access.FOREVER' | transloco)
                  }}</span>
                </li>
              }
            </ul>
          }
          <div class="mt-3 flex w-full flex-col gap-2">
            <a
              appButton
              variant="accent"
              [block]="true"
              [routerLink]="
                r.target.kind === 'BUNDLE'
                  ? ['/learn/library']
                  : ['/t', r.teacher.slug, r.target.kind === 'COURSE' ? 'c' : 'b', r.target.id]
              "
            >
              {{ 'redeem.open.' + r.target.kind | transloco }}
            </a>
            <button appButton type="button" variant="ghost" (click)="result.set(null)">
              {{ 'redeem.another' | transloco }}
            </button>
          </div>
        </section>
      } @else {
        <section class="flex flex-col gap-5 rounded-card bg-card p-6 shadow-card sm:p-8">
          <div class="flex flex-col gap-1">
            <h1 class="m-0 text-title font-semibold">{{ 'redeem.title' | transloco }}</h1>
            <p class="m-0 text-caption text-muted">{{ 'redeem.subtitle' | transloco }}</p>
          </div>
          <app-redeem-form [code]="code()" (redeemed)="done($event)" />
          @if (user(); as u) {
            <!-- Cards are often used on a family phone: say whose account gets the course. -->
            <p class="m-0 border-t border-line pt-4 text-caption text-muted">
              {{ 'redeem.account' | transloco }}
              <bdi class="font-medium text-fg">{{ u.fullName }}</bdi>
            </p>
          }
        </section>
      }
    </div>
  `,
})
export class RedeemPage {
  private readonly router = inject(Router);
  protected readonly user = inject(AuthService).user;
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;

  /** `?code=` from a card's QR. */
  readonly code = input<string>();
  protected readonly result = signal<RedeemResult | null>(null);

  protected done(result: RedeemResult): void {
    this.result.set(result);
    // A used code has no place in the address or the history.
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }
}
