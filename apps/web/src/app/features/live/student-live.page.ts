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
import type { LiveTicket, StudentLive } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxDurationPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PublicFrame } from '../public/public-frame';
import { type LiveLeft, LiveRoom } from './live-room';
import { StudentLiveApi } from './live.api';

/** Asked again this often around the class's time, and while in the room. */
const NEAR_MS = 20_000;
const IN_ROOM_MS = 60_000;
const DAY_SECONDS = 86_400;

/**
 * A live class for a student, /t/:slug/c/:courseId/live/:liveId (M7.1): its time with a countdown,
 * a way in once the teacher opens it, and the room. The page asks the server now and then, so the
 * way in appears by itself, and a class that is over takes everyone out.
 */
@Component({
  selector: 'app-student-live-page',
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
            [body]="'live.take.missing' | transloco"
          >
            <a appButton variant="ink" size="sm" [routerLink]="['/t', slug(), 'c', courseId()]">{{
              'learn.toCourse' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (live(); as x) {
        <div
          class="mx-auto flex w-full flex-col gap-4"
          [class]="ticket() ? 'max-w-5xl' : 'max-w-3xl'"
        >
          <a
            [routerLink]="['/t', slug(), 'c', x.course.id]"
            class="mt-2 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
              x.course.title
            }}</bdi>
          </a>

          @if (x.preview) {
            <p
              class="m-0 flex items-center gap-2 rounded-row bg-card px-4 py-2.5 text-caption text-muted shadow-card"
            >
              <app-icon name="eye" [size]="16" />{{ 'live.take.previewNote' | transloco }}
            </p>
          }

          @if (ticket(); as t) {
            <h1 class="m-0 text-heading font-semibold break-words">
              <bdi>{{ x.title }}</bdi>
            </h1>
            <app-live-room
              [ticket]="t"
              [raiseHand]="x.preview ? null : raiseHand"
              (left)="onLeft($event)"
            />
          } @else {
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
              <div class="flex flex-wrap items-start gap-3">
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <span class="text-caption text-muted"
                    ><bdi>{{ x.unitTitle }}</bdi></span
                  >
                  <h1 class="m-0 text-title font-semibold break-words">
                    <bdi>{{ x.title }}</bdi>
                  </h1>
                </div>
                @if (x.state === 'LIVE') {
                  <span
                    class="flex items-center gap-1.5 rounded-full bg-positive-soft px-3 py-1 text-caption font-medium text-positive"
                  >
                    <app-icon name="live" [size]="14" />{{ 'live.state.LIVE' | transloco }}
                  </span>
                }
              </div>
              <div class="num flex flex-wrap gap-2 text-caption">
                @if (x.startsAt) {
                  <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                    <app-icon name="calendar" [size]="14" />{{ x.startsAt | lxDate: when }}
                  </span>
                }
                <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                  <app-icon name="clock" [size]="14" />{{
                    x.durationMinutes | lxCount: 'live.minutes'
                  }}
                </span>
              </div>
              @if (x.record && x.state !== 'ENDED') {
                <p class="m-0 text-caption text-muted">{{ 'live.take.willRecord' | transloco }}</p>
              }
              @if (x.description) {
                <p class="m-0 text-body whitespace-pre-line">
                  <bdi>{{ x.description }}</bdi>
                </p>
              }

              @if (leftNotice(); as n) {
                <p class="m-0 rounded-row bg-row px-4 py-3 text-caption" role="status">
                  {{ n | transloco }}
                </p>
              }

              <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                @if (x.locked) {
                  <span class="flex flex-1 items-center gap-2 text-caption text-muted">
                    <app-icon name="lock" [size]="16" />{{ 'errors.LIVE_LOCKED' | transloco }}
                  </span>
                  <a
                    appButton
                    variant="ink"
                    size="sm"
                    [routerLink]="['/t', slug(), 'c', x.course.id]"
                    >{{ 'learn.toCourse' | transloco }}</a
                  >
                } @else if (x.canJoin) {
                  <span class="flex-1 basis-48 text-caption text-muted">{{
                    'live.take.openNow' | transloco
                  }}</span>
                  <button
                    appButton
                    type="button"
                    variant="accent"
                    [loading]="joining()"
                    (click)="join()"
                  >
                    <app-icon name="live" [size]="18" />{{ 'live.take.join' | transloco }}
                  </button>
                } @else if (x.state === 'SCHEDULED' && secondsLeft() > 0) {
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
                      'live.take.state.' + x.state | transloco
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
export class StudentLivePage implements OnInit {
  private readonly api = inject(StudentLiveApi);

  /** Route parameters (component input binding). */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly liveId = input.required<string>();

  protected readonly when = { dateStyle: 'full', timeStyle: 'short' } as const;
  protected readonly day = DAY_SECONDS;

  protected readonly live = signal<StudentLive | null>(null);
  protected readonly ticket = signal<LiveTicket | null>(null);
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
    const at = this.live()?.startsAt;
    if (!at) return 0;
    return Math.max(0, Math.ceil((Date.parse(at) - this.clock() - this.offset()) / 1000));
  });
  protected readonly daysLeft = computed(() => Math.floor(this.secondsLeft() / DAY_SECONDS));

  private askedAt = 0;

  protected readonly raiseHand = (up: boolean) => this.api.setHand(this.slug(), this.liveId(), up);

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

  /** Around the class's time, and in the room; not in a hidden tab, except from inside the room. */
  private dueToAsk(): boolean {
    const x = this.live();
    const since = Date.now() - this.askedAt;
    if (!x || this.joining()) return false;
    if (this.ticket()) return since >= IN_ROOM_MS;
    const near = x.state === 'LIVE' || x.state === 'ENDED' || this.secondsLeft() < 4500;
    return near && !document.hidden && since >= NEAR_MS;
  }

  protected async load(): Promise<void> {
    this.askedAt = Date.now();
    this.loadError.set(null);
    try {
      const live = await this.api.get(this.slug(), this.liveId());
      this.offset.set(Date.parse(live.now) - Date.now());
      this.live.set(live);
      if (this.ticket() && !live.canJoin) this.onLeft('ended');
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404) {
        this.ticket.set(null);
        this.missing.set(true);
        this.live.set(null);
      } else if (!this.live()) {
        // Once shown, a failed check in the background is simply tried again.
        this.loadError.set(error.messageKey);
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected async join(): Promise<void> {
    if (this.joining()) return;
    this.joining.set(true);
    this.joinError.set(null);
    this.leftNotice.set(null);
    try {
      this.ticket.set(await this.api.join(this.slug(), this.liveId()));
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
