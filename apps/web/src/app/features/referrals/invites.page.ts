import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { StudentInvite } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxDiscountPipe, REFERRAL_LOOKS } from './discount-text';
import { ReferralsApi } from './referrals.api';

/** Inviting friends (M8.5): the student's link to each teacher who offers it, and their coupons. */
@Component({
  selector: 'app-invites-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxDiscountPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'invites.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'invites.subtitle' | transloco }}</p>
      </div>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (invites(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-4 p-0 lg:grid-cols-2">
            @for (v of list; track v.teacher.slug; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i"
              >
                <strong class="text-heading font-semibold break-words"
                  ><bdi>{{ v.teacher.name }}</bdi></strong
                >
                @if (v.offer; as offer) {
                  <div class="flex flex-col gap-3 rounded-row bg-row p-4">
                    <p class="num m-0 text-body">
                      {{ 'invites.offer' | transloco: { discount: (offer.discount | lxDiscount) } }}
                    </p>
                    @if (offer.left === 0) {
                      <p class="m-0 text-caption text-muted">{{ 'invites.none' | transloco }}</p>
                    } @else {
                      <bdi dir="ltr" class="num text-caption break-all text-muted">{{
                        link(v)
                      }}</bdi>
                      <div class="flex flex-wrap gap-2">
                        <a
                          appButton
                          variant="accent"
                          size="sm"
                          target="_blank"
                          rel="noopener noreferrer"
                          [href]="whatsapp(v)"
                        >
                          <app-icon name="chat" [size]="15" />{{ 'invites.send' | transloco }}
                        </a>
                        <button
                          appButton
                          type="button"
                          variant="outline"
                          size="sm"
                          (click)="copy(v.teacher.slug, link(v))"
                        >
                          <app-icon
                            [name]="copied() === v.teacher.slug ? 'check' : 'copy'"
                            [size]="15"
                          />{{
                            (copied() === v.teacher.slug ? 'payments.copied' : 'invites.copy')
                              | transloco
                          }}
                        </button>
                      </div>
                      <p class="num m-0 text-caption text-muted">
                        {{ 'invites.rule' | transloco }}
                        {{ offer.couponDays | lxCount: 'invites.lasts' }}
                        @if (offer.left; as left) {
                          {{ left | lxCount: 'invites.left' }}
                        }
                      </p>
                    }
                  </div>
                } @else {
                  <p class="m-0 text-caption text-muted">{{ 'invites.closed' | transloco }}</p>
                }
                @if (v.joined || v.waiting) {
                  <p class="num m-0 text-caption text-muted">
                    @if (v.joined) {
                      {{ v.joined | lxCount: 'invites.joined' }}
                    }
                    @if (v.waiting) {
                      {{ v.waiting | lxCount: 'invites.waiting' }}
                    }
                  </p>
                }
                @if (v.coupons.length) {
                  <div class="flex flex-col gap-2">
                    <h2 class="m-0 text-caption font-medium">
                      {{ 'invites.coupons' | transloco }}
                    </h2>
                    <ul class="m-0 flex list-none flex-col gap-2 p-0">
                      @for (c of v.coupons; track c.code) {
                        <li
                          class="flex flex-wrap items-center gap-3 rounded-row p-3 ring-1 ring-line"
                        >
                          <span class="flex min-w-0 flex-1 flex-col">
                            <strong
                              class="num text-body font-semibold"
                              [class.text-muted]="c.state !== 'READY'"
                              ><bdi dir="ltr">{{ c.code }}</bdi></strong
                            >
                            <span class="num text-caption text-muted">
                              {{ c.discount | lxDiscount }} ·
                              {{
                                'referrals.until' | transloco: { date: (c.expiresOn | lxDate: day) }
                              }}
                            </span>
                          </span>
                          @if (c.state === 'READY') {
                            <button
                              appButton
                              type="button"
                              variant="outline"
                              size="sm"
                              (click)="copy(c.code, c.code)"
                            >
                              <app-icon
                                [name]="copied() === c.code ? 'check' : 'copy'"
                                [size]="15"
                              />{{
                                (copied() === c.code ? 'payments.copied' : 'coupons.copy')
                                  | transloco
                              }}
                            </button>
                          } @else {
                            <span
                              class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                              [class]="looks[c.state]"
                              >{{ 'invites.state.' + c.state | transloco }}</span
                            >
                          }
                        </li>
                      }
                    </ul>
                    <p class="m-0 text-caption text-muted">{{ 'invites.use' | transloco }}</p>
                  </div>
                }
              </li>
            }
          </ul>
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="users"
              [title]="'invites.emptyTitle' | transloco"
              [body]="'invites.emptyBody' | transloco"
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
export class InvitesPage {
  private readonly api = inject(ReferralsApi);
  private readonly transloco = inject(TranslocoService);

  protected readonly looks = REFERRAL_LOOKS;
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly invites = signal<StudentInvite[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly copied = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.invites.set(await this.api.mine());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected link({ teacher, offer }: StudentInvite): string {
    return `${window.location.origin}/t/${teacher.slug}?ref=${offer!.code}`;
  }

  protected whatsapp(invite: StudentInvite): string {
    const text = this.transloco.translate('invites.message', {
      teacher: invite.teacher.name,
      link: this.link(invite),
    });
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  protected async copy(id: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // Not allowed here: it is on screen to be copied by hand.
    }
    this.copied.set(id);
    setTimeout(() => {
      if (this.copied() === id) this.copied.set(null);
    }, 2000);
  }
}
