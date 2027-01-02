import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import {
  ratePercent,
  type LocalizedName,
  type MyBooking,
  type MyCenterCard,
  type MyGroup,
  type MyOffer,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { RouterLink } from '@angular/router';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { AttendanceApi } from '../centers/attendance.api';
import { markTone } from '../centers/group-attendance-list';
import { SlotPipe } from '../centers/schedule-format';
import { drawQr, type PrintCard } from '../codes/code-print-sheet';
import { LearnApi } from '../learn/learn.api';
import { nameIn } from '../public/public-text';

/**
 * "My groups" on the student home (M5.5a): the center groups the student has a place in, with
 * their weekly times, the next meeting and how to reach the branch. Above them, places offered
 * from a waitlist to accept or decline before they end (M5.5b); below, the student's card in each
 * center, shown at the door (M5.6a). Hidden when there are none or when they cannot load (the rest
 * of the home still works).
 */
@Component({
  selector: 'app-my-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, Alert, Button, Icon, SlotPipe],
  template: `
    @if (offers().length) {
      <section class="flex flex-col gap-4" data-group-offers>
        <div class="flex flex-col gap-1">
          <h2 class="m-0 text-heading font-semibold">{{ 'groupOffers.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'groupOffers.body' | transloco }}</p>
        </div>
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (o of offers(); track o.id) {
            <li
              class="flex flex-col gap-3 rounded-card border border-accent bg-card p-5 shadow-card"
              data-group-offer
            >
              <div class="flex flex-col gap-1">
                <span class="text-caption text-muted"
                  ><bdi>{{ o.center.name }}</bdi></span
                >
                <strong class="text-body font-semibold"
                  ><bdi>{{ o.group.name }}</bdi></strong
                >
                <span class="text-caption"
                  >{{ name(o.subject) }} <span class="text-muted">·</span>
                  <span class="text-muted">{{ name(o.grade) }}</span></span
                >
              </div>
              <span class="flex items-center gap-1.5 text-caption">
                <app-icon name="user" [size]="14" class="text-muted" />
                <bdi>{{ o.teacherName }}</bdi>
              </span>
              @if (o.slots.length) {
                <ul class="m-0 flex list-none flex-col gap-1 p-0">
                  @for (s of o.slots; track $index) {
                    <li class="num rounded-row bg-row px-3 py-1.5 text-caption">
                      {{ s | lxSlot }}
                    </li>
                  }
                </ul>
              }
              <span class="num flex items-center gap-1.5 text-caption font-medium" data-offer-until>
                <app-icon name="clock" [size]="14" class="text-accent" />
                {{ 'groupOffers.until' | transloco: { until: (o.expiresAt | lxDate: dateTime) } }}
              </span>
              <div class="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="deciding() === o.id + ':yes'"
                  [disabled]="!!deciding()"
                  (click)="decide(o, true)"
                  data-offer-accept
                >
                  <app-icon name="check" [size]="15" />{{ 'groupOffers.accept' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [loading]="deciding() === o.id + ':no'"
                  [disabled]="!!deciding()"
                  (click)="decide(o, false)"
                  data-offer-decline
                >
                  {{ 'groupOffers.decline' | transloco }}
                </button>
              </div>
            </li>
          }
        </ul>
      </section>
    }
    @if (bookings().length) {
      <section class="flex flex-col gap-3" data-my-bookings>
        <h2 class="m-0 text-heading font-semibold">{{ 'booking.mine' | transloco }}</h2>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (b of bookings(); track b.id) {
            <li
              class="flex flex-wrap items-center justify-between gap-3 rounded-card bg-card px-4 py-3 shadow-card"
              data-my-booking
            >
              <span class="flex min-w-0 flex-col gap-0.5">
                <strong class="truncate text-body font-semibold"
                  ><bdi>{{ b.group.name }}</bdi></strong
                >
                <span class="text-caption text-muted"
                  ><bdi>{{ b.center.name }}</bdi> · {{ 'booking.kind.' + b.kind | transloco }} ·
                  <span class="num">{{
                    'booking.sent' | transloco: { when: (b.createdAt | lxDate: dateTime) }
                  }}</span></span
                >
              </span>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [loading]="cancelling() === b.id"
                [disabled]="!!cancelling()"
                (click)="cancel(b)"
                data-cancel-booking
              >
                {{ 'booking.cancel' | transloco }}
              </button>
            </li>
          }
        </ul>
      </section>
    }
    @if (notice(); as n) {
      <app-alert [tone]="n.tone" data-offer-notice>{{ n.key | transloco: n.params }}</app-alert>
    }
    @if (groups().length) {
      <section class="flex flex-col gap-4" data-my-groups>
        <h2 class="m-0 text-heading font-semibold">{{ 'myGroups.title' | transloco }}</h2>
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (g of groups(); track g.enrollmentId) {
            <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-my-group>
              <div class="flex flex-col gap-1">
                <span class="text-caption text-muted"
                  ><bdi>{{ g.center.name }}</bdi></span
                >
                <strong class="text-body font-semibold"
                  ><bdi>{{ g.group.name }}</bdi></strong
                >
                <span class="text-caption"
                  >{{ name(g.subject) }} <span class="text-muted">·</span>
                  <span class="text-muted">{{ name(g.grade) }}</span></span
                >
              </div>
              <div class="flex flex-col gap-1.5 text-caption">
                <span class="flex items-center gap-1.5">
                  <app-icon name="user" [size]="14" class="text-muted" />
                  <bdi>{{ g.teacherName }}</bdi>
                </span>
                @if (g.group.mode !== 'ONLINE') {
                  <span class="flex items-center gap-1.5">
                    <app-icon name="map-pin" [size]="14" class="text-muted" />
                    <bdi>{{ g.branch.name }}</bdi>
                    @if (g.branch.area) {
                      · <bdi>{{ g.branch.area }}</bdi>
                    }
                  </span>
                } @else {
                  <span class="flex items-center gap-1.5">
                    <app-icon name="monitor" [size]="14" class="text-muted" />
                    {{ 'groups.mode.ONLINE' | transloco }}
                  </span>
                }
              </div>
              @if (g.slots.length) {
                <ul class="m-0 flex list-none flex-col gap-1 p-0">
                  @for (s of g.slots; track $index) {
                    <li class="num rounded-row bg-row px-3 py-1.5 text-caption">
                      {{ s | lxSlot }}
                    </li>
                  }
                </ul>
              }
              @if (g.attendance; as a) {
                <div
                  class="flex flex-wrap items-center justify-between gap-2 rounded-row bg-row px-3.5 py-2.5 text-caption"
                  data-my-rate
                >
                  <span>
                    {{ 'rate.mine' | transloco }}:
                    <strong class="num font-semibold">{{
                      'rate.short' | transloco: { percent: pct(a.rate) }
                    }}</strong>
                    <span class="num text-muted">&nbsp;({{ 'rate.of' | transloco: a.rate }})</span>
                  </span>
                  @if (a.recent.length) {
                    <ul
                      class="m-0 flex list-none gap-1 p-0"
                      [attr.aria-label]="'rate.recent' | transloco"
                    >
                      @for (m of a.recent; track m.startsAt) {
                        <li
                          class="rounded-full px-2 py-0.5 text-tag font-medium"
                          [class]="markTone(m.status)"
                          [title]="m.startsAt | lxDate: dateTime"
                          [attr.data-mark]="m.status"
                        >
                          {{ 'roll.status.' + m.status | transloco }}
                        </li>
                      }
                    </ul>
                  }
                </div>
              }
              @if (g.cancelled.length) {
                <ul class="m-0 flex list-none flex-col gap-1 p-0" data-my-cancelled>
                  @for (c of g.cancelled; track c.startsAt) {
                    <li
                      class="flex flex-col gap-0.5 rounded-row bg-accent-soft px-3 py-1.5 text-caption text-accent-text"
                    >
                      <span class="num"
                        >{{ 'sessionChanges.mine.cancelled' | transloco }}:
                        <span class="line-through">{{ c.startsAt | lxDate: dateTime }}</span></span
                      >
                      <span class="num font-medium">
                        @if (c.makeupAt) {
                          {{
                            'sessionChanges.mine.makeup'
                              | transloco: { time: (c.makeupAt | lxDate: dateTime) }
                          }}
                        } @else {
                          {{ 'sessionChanges.noMakeup' | transloco }}
                        }
                      </span>
                    </li>
                  }
                </ul>
              }
              <div
                class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-caption"
              >
                <span class="num text-muted" data-next-session>
                  @if (g.nextSessionAt) {
                    {{ 'groups.next' | transloco }}: {{ g.nextSessionAt | lxDate: dateTime }}
                    @if (g.nextKind && g.nextKind !== 'REGULAR') {
                      <span
                        class="ms-1 rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                        data-next-kind
                        >{{ 'sessionChanges.kind.' + g.nextKind | transloco }}</span
                      >
                    }
                  } @else {
                    {{ 'groups.noNext' | transloco }}
                  }
                </span>
                <span class="flex items-center gap-3">
                  @if (g.liveNow || g.group.mode === 'ONLINE') {
                    <a
                      appButton
                      size="sm"
                      [variant]="g.liveNow ? 'accent' : 'outline'"
                      [routerLink]="['/t', g.center.slug, 'g', g.group.id]"
                      data-group-room
                    >
                      <app-icon name="live" [size]="15" />{{
                        (g.liveNow ? 'live.take.join' : 'myGroups.room') | transloco
                      }}
                    </a>
                  }
                  @if (g.branch.phone) {
                    <a
                      class="text-fg"
                      [href]="'tel:' + g.branch.phone"
                      [attr.aria-label]="'myGroups.call' | transloco"
                      ><app-icon name="phone" [size]="16"
                    /></a>
                  }
                  @if (g.branch.mapUrl && g.group.mode !== 'ONLINE') {
                    <a
                      class="text-fg"
                      [href]="g.branch.mapUrl"
                      target="_blank"
                      rel="noopener"
                      [attr.aria-label]="'centerPage.map' | transloco"
                      ><app-icon name="map-pin" [size]="16"
                    /></a>
                  }
                </span>
              </div>
            </li>
          }
        </ul>
      </section>
    }
    @if (cards().length) {
      <section class="flex flex-col gap-3" data-my-cards>
        <div class="flex flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'cards.mine' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'cards.mineHint' | transloco }}</p>
        </div>
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (c of cards(); track c.center.slug) {
            <li
              class="flex items-center justify-between gap-4 rounded-card bg-card p-5 shadow-card"
              data-my-card
            >
              <div class="flex min-w-0 flex-col gap-1">
                <span class="text-caption text-muted"
                  ><bdi>{{ c.center.name }}</bdi></span
                >
                <strong class="truncate text-body font-semibold"
                  ><bdi>{{ c.name }}</bdi></strong
                >
                <span class="mt-1 text-tag text-muted">{{ 'cards.number' | transloco }}</span>
                <span class="num text-kpi font-semibold tracking-wide" dir="ltr">{{
                  c.number
                }}</span>
              </div>
              <svg
                class="size-28 flex-none rounded-row"
                [attr.viewBox]="'-2 -2 ' + (c.qr.size + 4) + ' ' + (c.qr.size + 4)"
                shape-rendering="crispEdges"
                role="img"
                [attr.aria-label]="'cards.qr' | transloco"
              >
                <rect x="-2" y="-2" width="100%" height="100%" fill="#fff" />
                <path [attr.d]="c.qr.path" fill="#000" />
              </svg>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class MyGroupsSection implements OnInit {
  /** A rate as a whole percent, or null before any session counted (M5.6b). */
  protected readonly pct = ratePercent;

  protected readonly markTone = markTone;

  private readonly learn = inject(LearnApi);
  private readonly language = inject(LanguageService);
  private readonly attendance = inject(AttendanceApi);

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly groups = signal<MyGroup[]>([]);
  protected readonly offers = signal<MyOffer[]>([]);
  protected readonly bookings = signal<MyBooking[]>([]);
  /** The student's card in each center, shown on the phone at the door (M5.6a). */
  protected readonly cards = signal<(MyCenterCard & { qr: PrintCard['qr'] })[]>([]);
  protected readonly cancelling = signal<string | null>(null);
  /** `<offer id>:yes|no` while a choice is being sent. */
  protected readonly deciding = signal<string | null>(null);
  protected readonly notice = signal<{
    tone: 'success' | 'error';
    key: string;
    params?: Record<string, string>;
  } | null>(null);

  ngOnInit(): void {
    this.loadGroups();
    this.loadOffers();
    void this.loadCards();
    this.learn.bookings().then(
      (r) => this.bookings.set(r.items),
      () => this.bookings.set([]),
    );
  }

  private async loadCards(): Promise<void> {
    try {
      const { cards } = await this.attendance.myCards();
      this.cards.set(
        await Promise.all(cards.map(async (c) => ({ ...c, qr: await drawQr(c.code) }))),
      );
    } catch {
      this.cards.set([]);
    }
  }

  protected async cancel(b: MyBooking): Promise<void> {
    this.cancelling.set(b.id);
    this.notice.set(null);
    try {
      this.bookings.set((await this.learn.cancelBooking(b.id)).items);
      this.notice.set({
        tone: 'success',
        key: 'booking.cancelled',
        params: { group: b.group.name },
      });
    } catch (e) {
      this.notice.set({ tone: 'error', key: toApiError(e).messageKey });
    } finally {
      this.cancelling.set(null);
    }
  }

  private loadGroups(): void {
    this.learn.groups().then(
      (groups) => this.groups.set(groups),
      () => this.groups.set([]),
    );
  }

  private loadOffers(): void {
    this.learn.groupOffers().then(
      (offers) => this.offers.set(offers),
      () => this.offers.set([]),
    );
  }

  protected async decide(offer: MyOffer, accept: boolean): Promise<void> {
    this.deciding.set(`${offer.id}:${accept ? 'yes' : 'no'}`);
    this.notice.set(null);
    try {
      await this.learn.decideOffer(offer.id, accept);
      this.notice.set(
        accept
          ? { tone: 'success', key: 'groupOffers.accepted', params: { group: offer.group.name } }
          : { tone: 'success', key: 'groupOffers.declined' },
      );
      if (accept) this.loadGroups();
    } catch (e) {
      this.notice.set({ tone: 'error', key: toApiError(e).messageKey });
    } finally {
      this.deciding.set(null);
      this.loadOffers();
    }
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}
