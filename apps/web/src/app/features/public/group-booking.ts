import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injectable,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { type MyBooking, normalizeEgyptianMobile, type PlaceStatus } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { LearnApi } from '../learn/learn.api';

/** The signed-in student's open requests, asked once for every card of the page. */
@Injectable({ providedIn: 'root' })
export class MyBookingsStore {
  private readonly learn = inject(LearnApi);
  readonly items = signal<MyBooking[]>([]);
  /** Whose requests are held: another account asks again. */
  private owner: string | null = null;

  load(userId: string): void {
    if (this.owner === userId) return;
    this.owner = userId;
    this.items.set([]);
    this.learn.bookings().then(
      (r) => this.owner === userId && this.items.set(r.items),
      () => {
        if (this.owner === userId) this.owner = null;
      },
    );
  }

  set(items: MyBooking[]): void {
    this.items.set(items);
  }
}

/**
 * Asking for a place from a center's page (M5.5d, D106), on a listed group's card. A guest signs
 * in first and comes back here; a student without a confirmed phone types one. A full group asks
 * for its waitlist instead. The request holds no place: the desk confirms it.
 */
@Component({
  selector: 'app-group-booking',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon],
  template: `
    @if (shown()) {
      <div class="flex flex-col gap-2 border-t border-line pt-3" data-booking>
        @if (pending()) {
          <span
            class="flex items-center gap-1.5 text-caption font-medium text-positive"
            data-booked
          >
            <app-icon name="check" [size]="14" />{{ 'booking.pending' | transloco }}
          </span>
        } @else if (!user()) {
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            class="self-start"
            (click)="signIn()"
            data-book
          >
            {{ label() | transloco }}
          </button>
        } @else if (open()) {
          <form class="flex flex-col gap-2" (submit)="$event.preventDefault(); send()">
            <p class="m-0 text-caption text-muted">{{ 'booking.how' | transloco }}</p>
            @if (needsPhone()) {
              <label class="flex flex-col gap-1 text-caption">
                <span class="font-medium">{{ 'booking.phone' | transloco }}</span>
                <input
                  class="lx-input num"
                  dir="ltr"
                  inputmode="tel"
                  autocomplete="tel"
                  placeholder="010…"
                  [value]="phone()"
                  (input)="phone.set($any($event.target).value)"
                  data-book-phone
                />
              </label>
            }
            @if (error(); as key) {
              <app-alert>{{ key | transloco }}</app-alert>
            }
            <span class="flex flex-wrap gap-2">
              <button
                appButton
                type="submit"
                variant="accent"
                size="sm"
                [loading]="busy()"
                data-book-send
              >
                {{ 'booking.send' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="open.set(false)">
                {{ 'common.cancel' | transloco }}
              </button>
            </span>
          </form>
        } @else {
          <button
            appButton
            type="button"
            [variant]="status() === 'FULL' ? 'outline' : 'accent'"
            size="sm"
            class="self-start"
            (click)="open.set(true)"
            data-book
          >
            {{ label() | transloco }}
          </button>
        }
      </div>
    }
  `,
})
export class GroupBooking {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly learn = inject(LearnApi);
  private readonly store = inject(MyBookingsStore);

  readonly slug = input.required<string>();
  readonly groupId = input.required<string>();
  readonly status = input<PlaceStatus | undefined>(undefined);

  protected readonly user = this.auth.user;
  protected readonly open = signal(false);
  protected readonly phone = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Guests and students; staff-only accounts do not book. */
  protected readonly shown = computed(() => {
    const u = this.user();
    return !u || u.roles.includes('STUDENT');
  });
  protected readonly pending = computed(() =>
    this.store.items().some((b) => b.group.id === this.groupId()),
  );
  protected readonly needsPhone = computed(() => {
    const u = this.user();
    return !u?.phone || !u.phoneVerified;
  });
  protected readonly label = computed(() =>
    this.status() === 'FULL' ? 'booking.wait' : 'booking.book',
  );

  constructor() {
    effect(() => {
      const id = this.user()?.id;
      if (id) untracked(() => this.store.load(id));
    });
  }

  protected signIn(): void {
    void this.router.navigate(['/auth/login'], { queryParams: { next: this.router.url } });
  }

  protected async send(): Promise<void> {
    this.error.set(null);
    let phone: string | undefined;
    if (this.needsPhone()) {
      phone = normalizeEgyptianMobile(this.phone()) ?? undefined;
      if (!phone) {
        this.error.set('fields.INVALID_PHONE');
        return;
      }
    }
    this.busy.set(true);
    try {
      const mine = await this.learn.book({ center: this.slug(), groupId: this.groupId(), phone });
      this.store.set(mine.items);
      this.open.set(false);
    } catch (e) {
      const error = toApiError(e);
      this.error.set(
        error.fieldErrors[0] ? `fields.${error.fieldErrors[0].code}` : error.messageKey,
      );
    } finally {
      this.busy.set(false);
    }
  }
}
