import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LiveTicket, StudentGroupLive } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxDurationPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PublicFrame } from '../public/public-frame';
import { type LiveLeft, LiveRoom } from './live-room';
import { StudentGroupLiveApi } from './live.api';

/** Asked again this often around the session's time, and while in the room. */
const NEAR_MS = 20_000;
const IN_ROOM_MS = 60_000;
const DAY_SECONDS = 86_400;

/**
 * The online room of a student's group, /t/:slug/g/:groupId (M7.4): the session open now, or the
 * next one with a countdown. One address for all the group's sessions, so a change of timetable
 * breaks no link. The page asks the server now and then, so the way in appears by itself.
 */
@Component({
  selector: 'app-student-group-live-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxDurationPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
    LiveRoom,
  ],
  host: { class: 'block' },
  template: `
    <app-public-frame>
      @if (loading()) {
        <section class="mx-auto mt-4 w-full max-w-3xl rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else if (missing()) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-empty-state
            icon="live"
            [title]="'errors.LIVE_NOT_FOUND' | transloco"
            [body]="'live.group.takeMissing' | transloco"
          >
            <a appButton variant="ink" size="sm" routerLink="/learn">{{
              'live.group.home' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (page(); as p) {
        <div
          class="mx-auto flex w-full flex-col gap-4"
          [class]="ticket() ? 'max-w-5xl' : 'max-w-3xl'"
        >
          <a
            routerLink="/learn"
            class="mt-2 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
              'live.group.home' | transloco
            }}
          </a>

          @if (ticket(); as t) {
            <h1 class="m-0 text-heading font-semibold break-words">
              <bdi>{{ p.group.name }}</bdi>
            </h1>
            <app-live-room [ticket]="t" [raiseHand]="raiseHand" (left)="onLeft($event)" />
          } @else {
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
              <div class="flex flex-wrap items-start gap-3">
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <span class="text-caption text-muted"
                    ><bdi>{{ p.center.name }}</bdi></span
                  >
                  <h1 class="m-0 text-title font-semibold break-words">
                    <bdi>{{ p.group.name }}</bdi>
                  </h1>
                  <span class="text-caption text-muted">{{
                    'live.group.with' | transloco: { name: p.teacherName }
                  }}</span>
                </div>
                @if (p.session?.state === 'LIVE') {
                  <span
                    class="flex items-center gap-1.5 rounded-full bg-positive-soft px-3 py-1 text-caption font-medium text-positive"
                  >
                    <app-icon name="live" [size]="14" />{{ 'live.state.LIVE' | transloco }}
                  </span>
                }
              </div>

              @if (p.session; as s) {
                <div class="num flex flex-wrap gap-2 text-caption">
                  <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                    <app-icon name="calendar" [size]="14" />{{ s.startsAt | lxDate: when }}
                  </span>
                  <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                    <app-icon name="clock" [size]="14" />{{
                      s.durationMinutes | lxCount: 'live.minutes'
                    }}
                  </span>
                </div>
              }

              @if (leftNotice(); as n) {
                <p class="m-0 rounded-row bg-row px-4 py-3 text-caption" role="status">
                  {{ n | transloco }}
                </p>
              }

              <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                @if (!p.session) {
                  <p class="m-0 text-caption text-muted">{{ 'live.group.none' | transloco }}</p>
                } @else if (p.session.canJoin) {
                  <span class="flex-1 basis-48 text-caption text-muted">{{
                    'live.take.openNow' | transloco
                  }}</span>
                  <button
                    appButton
                    type="button"
                    variant="accent"
                    [loading]="joining()"
                    (click)="join()"
                    data-join
                  >
                    <app-icon name="live" [size]="18" />{{ 'live.take.join' | transloco }}
                  </button>
                } @else if (p.session.state === 'SCHEDULED' && p.group.mode === 'BOTH') {
                  <p class="m-0 flex items-center gap-2 text-caption text-muted" role="status">
                    <app-icon name="map-pin" [size]="16" />{{ 'live.group.atBranch' | transloco }}
                  </p>
                } @else if (p.session.state === 'SCHEDULED' && secondsLeft() > 0) {
                  <div class="flex flex-col gap-1">
                    <span class="text-caption text-muted">{{
                      'live.take.startsIn' | transloco
                    }}</span>
                    <span class="num self-start text-title font-semibold" dir="ltr">
                      @if (secondsLeft() < day) {
                        {{ secondsLeft() | lxDuration }}
                      } @else {
                        <span dir="auto">{{ daysLeft() | lxCount: 'live.days' }}</span>
                      }
                    </span>
                    <span class="text-caption text-muted">{{
                      'live.take.opensByItself' | transloco
                    }}</span>
                  </div>
                } @else {
                  <p class="m-0 flex items-center gap-2 text-caption text-muted" role="status">
                    <app-icon name="clock" [size]="16" />{{
                      'live.take.state.' + p.session.state | transloco
                    }}
                  </p>
                }
              </div>
              @if (joinError(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
            </section>
          }
        </div>
      }
    </app-public-frame>
  `,
})
export class StudentGroupLivePage implements OnInit {
  private readonly api = inject(StudentGroupLiveApi);

  /** Route parameters (component input binding). */
  readonly slug = input.required<string>();
  readonly groupId = input.required<string>();

  protected readonly when = { dateStyle: 'full', timeStyle: 'short' } as const;
  protected readonly day = DAY_SECONDS;

  protected readonly page = signal<StudentGroupLive | null>(null);
  protected readonly ticket = signal<LiveTicket | null>(null);
  /** The session of the room the student is in. */
  private readonly joined = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly joining = signal(false);
  protected readonly joinError = signal<string | null>(null);
  protected readonly leftNotice = signal<string | null>(null);

  /** The server's clock, kept from its last answer. */
  private readonly offset = signal(0);
  private readonly clock = signal(Date.now());
  protected readonly secondsLeft = computed(() => {
    const at = this.page()?.session?.startsAt;
    if (!at) return 0;
    return Math.max(0, Math.ceil((Date.parse(at) - this.clock() - this.offset()) / 1000));
  });
  protected readonly daysLeft = computed(() => Math.floor(this.secondsLeft() / DAY_SECONDS));

  private askedAt = 0;

  protected readonly raiseHand = (up: boolean) =>
    this.api.setHand(this.slug(), this.groupId(), this.joined()!, up);

  constructor() {
    const timer = setInterval(() => {
      this.clock.set(Date.now());
      if (this.dueToAsk()) void this.load();
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.load();
  }

  /** Around the session's time, and in the room; not in a hidden tab, except from inside it. */
  private dueToAsk(): boolean {
    const p = this.page();
    const since = Date.now() - this.askedAt;
    if (!p || this.joining()) return false;
    if (this.ticket()) return since >= IN_ROOM_MS;
    const near = !!p.session && (p.session.state !== 'SCHEDULED' || this.secondsLeft() < 4500);
    return near && !document.hidden && since >= NEAR_MS;
  }

  protected async load(): Promise<void> {
    this.askedAt = Date.now();
    this.loadError.set(null);
    try {
      const page = await this.api.get(this.slug(), this.groupId());
      this.offset.set(Date.parse(page.now) - Date.now());
      this.page.set(page);
      // The room they are in is over; another session may be the one shown now.
      if (this.ticket() && !(page.session?.canJoin && page.session.id === this.joined())) {
        this.onLeft('ended');
      }
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404) {
        this.ticket.set(null);
        this.missing.set(true);
        this.page.set(null);
      } else if (!this.page()) {
        // Once shown, a failed check in the background is simply tried again.
        this.loadError.set(error.messageKey);
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected async join(): Promise<void> {
    const session = this.page()?.session;
    if (!session || this.joining()) return;
    this.joining.set(true);
    this.joinError.set(null);
    this.leftNotice.set(null);
    try {
      const ticket = await this.api.join(this.slug(), this.groupId(), session.id);
      this.joined.set(session.id);
      this.ticket.set(ticket);
    } catch (e) {
      this.joinError.set(toApiError(e).messageKey);
      await this.load();
    } finally {
      this.joining.set(false);
    }
  }

  protected onLeft(why: LiveLeft): void {
    this.ticket.set(null);
    this.leftNotice.set(why === 'left' || why === 'ended' ? null : `live.left.${why}`);
    void this.load();
  }
}
