import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DeskBooking, StudentClash } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BookingsApi } from './bookings.api';

/**
 * Booking requests from the center's page (M5.5d, D106), oldest first. The desk calls the student,
 * then confirms a place (under the usual rules), puts them on a full group's waitlist, or declines
 * with an optional reason. Unanswered requests end after 7 days.
 */
@Component({
  selector: 'app-bookings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'bookings.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'bookings.subtitle' | transloco }}</p>
      </div>

      @if (notice(); as n) {
        <app-alert tone="success" data-bookings-notice>{{
          n.key | transloco: { name: n.name, group: n.group }
        }}</app-alert>
      }
      @if (clashes().length) {
        <app-alert tone="info">{{
          'enrollment.clash' | transloco: { groups: clashNames() }
        }}</app-alert>
      }

      @if (loading()) {
        <app-skeleton-rows [rows]="4" />
      } @else if (loadError(); as key) {
        <app-error-state [messageKey]="key" (retry)="load()" />
      } @else if (!items().length) {
        <app-empty-state
          icon="inbox"
          [title]="'bookings.empty' | transloco"
          [body]="'bookings.emptyHint' | transloco"
        />
      } @else {
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (b of items(); track b.id) {
            <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-booking-row>
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <strong class="truncate text-body font-semibold"
                    ><bdi>{{ b.fullName }}</bdi></strong
                  >
                  <a
                    class="num text-caption text-fg no-underline hover:underline"
                    dir="ltr"
                    [href]="'tel:' + b.phone"
                    >{{ local(b.phone) }}</a
                  >
                </div>
                <span
                  class="rounded-full px-2.5 py-0.5 text-tag font-medium"
                  [class]="
                    b.kind === 'WAITLIST' ? 'bg-row text-muted' : 'bg-accent-soft text-accent'
                  "
                  [attr.data-kind]="b.kind"
                  >{{ 'bookings.kind.' + b.kind | transloco }}</span
                >
              </div>
              <div class="flex flex-col gap-1 text-caption">
                <a
                  [routerLink]="['../groups', b.group.id]"
                  class="font-medium text-fg no-underline hover:underline"
                  ><bdi>{{ b.group.name }}</bdi></a
                >
                <span class="num" [class]="b.free ? 'text-positive' : 'text-muted'">{{
                  b.free
                    ? ('transfer.free' | transloco: { n: b.free })
                    : ('transfer.full' | transloco)
                }}</span>
                @if (b.already) {
                  <span class="flex items-center gap-1 text-accent" data-already>
                    <app-icon name="alert" [size]="13" />{{
                      'bookings.already.' + b.already | transloco
                    }}
                  </span>
                }
                <span class="num text-muted"
                  >{{ 'bookings.asked' | transloco: { when: (b.createdAt | lxDate: dateTime) } }} ·
                  {{
                    'bookings.until' | transloco: { when: (b.expiresAt | lxDate: dateTime) }
                  }}</span
                >
              </div>

              @if (declining() === b.id) {
                <form
                  class="flex flex-col gap-2 rounded-row bg-row p-3"
                  (submit)="$event.preventDefault(); decline(b)"
                >
                  <label class="flex flex-col gap-1 text-caption">
                    <span class="text-muted">{{ 'bookings.reason' | transloco }}</span>
                    <input
                      class="lx-input"
                      maxlength="200"
                      [value]="reason()"
                      (input)="reason.set($any($event.target).value)"
                      data-decline-reason
                    />
                  </label>
                  <span class="flex flex-wrap gap-2">
                    <button
                      appButton
                      type="submit"
                      variant="accent"
                      size="sm"
                      [loading]="busy() === b.id"
                      data-decline-send
                    >
                      {{ 'bookings.decline' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="declining.set(null)"
                    >
                      {{ 'common.cancel' | transloco }}
                    </button>
                  </span>
                </form>
              } @else {
                @if (errorFor()?.id === b.id) {
                  <app-alert>{{ errorFor()!.key | transloco }}</app-alert>
                }
                <div class="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                  @if (b.free && b.already !== 'ENROLLED') {
                    <button
                      appButton
                      type="button"
                      variant="accent"
                      size="sm"
                      [loading]="busy() === b.id"
                      [disabled]="!!busy()"
                      (click)="confirm(b, 'PLACE')"
                      data-confirm
                    >
                      <app-icon name="check" [size]="15" />{{ 'bookings.confirm' | transloco }}
                    </button>
                  } @else if (!b.already) {
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      [loading]="busy() === b.id"
                      [disabled]="!!busy()"
                      (click)="confirm(b, 'WAITLIST')"
                      data-confirm-wait
                    >
                      <app-icon name="clock" [size]="15" />{{ 'bookings.toWaitlist' | transloco }}
                    </button>
                  }
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [disabled]="!!busy()"
                    (click)="startDecline(b)"
                    data-decline
                  >
                    {{ 'bookings.decline' | transloco }}
                  </button>
                </div>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class BookingsPage implements OnInit {
  private readonly api = inject(BookingsApi);

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly items = signal<DeskBooking[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly declining = signal<string | null>(null);
  protected readonly reason = signal('');
  protected readonly errorFor = signal<{ id: string; key: string } | null>(null);
  protected readonly notice = signal<{ key: string; name: string; group: string } | null>(null);
  protected readonly clashes = signal<StudentClash[]>([]);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.items.set((await this.api.list()).items);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async confirm(b: DeskBooking, as: 'PLACE' | 'WAITLIST'): Promise<void> {
    await this.act(b, async () => {
      const result = await this.api.confirm(b.id, { as });
      this.items.set(result.items);
      this.clashes.set(result.clashes);
      this.notice.set({
        key: as === 'PLACE' ? 'bookings.confirmed' : 'bookings.waitlisted',
        name: b.fullName,
        group: b.group.name,
      });
    });
  }

  protected startDecline(b: DeskBooking): void {
    this.declining.set(b.id);
    this.reason.set('');
  }

  protected async decline(b: DeskBooking): Promise<void> {
    await this.act(b, async () => {
      const reason = this.reason().trim() || undefined;
      this.items.set((await this.api.decline(b.id, { reason })).items);
      this.declining.set(null);
      this.notice.set({ key: 'bookings.declined', name: b.fullName, group: b.group.name });
    });
  }

  private async act(b: DeskBooking, run: () => Promise<void>): Promise<void> {
    this.busy.set(b.id);
    this.errorFor.set(null);
    this.notice.set(null);
    this.clashes.set([]);
    try {
      await run();
    } catch (e) {
      this.errorFor.set({ id: b.id, key: toApiError(e).messageKey });
      // The list may have moved on (answered elsewhere, group now full).
      try {
        this.items.set((await this.api.list()).items);
      } catch {
        // It stays as it was.
      }
    } finally {
      this.busy.set(null);
    }
  }

  protected clashNames(): string {
    return this.clashes()
      .map((c) => c.groupName)
      .join('، ');
  }

  /** +2010… shown the way Egyptians write it: 010… */
  protected local(phone: string): string {
    return phone.replace(/^\+20/, '0');
  }
}
