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
import type { GroupLiveDetail, LiveTicket } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LiveAttendanceList } from './live-attendance';
import { type LiveLeft, LiveRoom } from './live-room';
import { GroupLiveApi } from './live.api';

/**
 * One session of a center's group given online (M7.4): opening it, the room, and who came. Its
 * time comes from the group's weekly slots, so there is nothing to set here.
 */
@Component({
  selector: 'app-group-class-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    LiveAttendanceList,
    LiveRoom,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="../.."
        class="flex items-center gap-1.5 self-start text-caption font-medium text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'live.group.back' | transloco
        }}
      </a>

      @if (loading()) {
        <app-skeleton-rows [rows]="4" />
      } @else if (missing()) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="live"
            [title]="'errors.LIVE_NOT_FOUND' | transloco"
            [body]="'live.group.gone' | transloco"
          />
        </section>
      } @else if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load()" />
      } @else if (session(); as x) {
        <header class="flex flex-wrap items-start gap-4">
          <span
            class="flex size-12 flex-none items-center justify-center rounded-full bg-row text-fg"
          >
            <app-icon name="live" [size]="22" />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <h1 class="m-0 text-kpi font-semibold break-words">
              <bdi>{{ x.group.name }}</bdi>
            </h1>
            <span class="text-caption text-muted">{{
              'live.group.with' | transloco: { name: x.teacherName }
            }}</span>
            <span class="num text-caption text-muted">
              {{ x.startsAt | lxDate: when }} ·
              {{ x.durationMinutes | lxCount: 'live.minutes' }}
            </span>
          </div>
          <span
            class="rounded-full px-3 py-1 text-caption font-medium"
            [class]="
              x.state === 'LIVE'
                ? 'bg-positive-soft text-positive'
                : x.state === 'MISSED'
                  ? 'bg-accent-soft text-accent-text'
                  : 'bg-row text-muted'
            "
            data-state
            >{{ 'live.state.' + x.state | transloco }}</span
          >
        </header>

        @if (notice(); as n) {
          <app-alert tone="info">{{ n | transloco }}</app-alert>
        }
        @if (actionError(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }

        @if (ticket(); as t) {
          <app-live-room
            [ticket]="t"
            [host]="true"
            [ending]="busy() === 'end'"
            [setSpeaker]="setSpeaker"
            (left)="onLeft($event)"
            (end)="end()"
          />
        } @else {
          <section class="flex flex-wrap items-center gap-4 rounded-card bg-card p-5 shadow-card">
            <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <h2 class="m-0 text-body font-semibold">
                {{ 'live.open.title.' + x.state | transloco }}
              </h2>
              <p class="num m-0 text-caption text-muted">
                @if (!x.canHost) {
                  {{ 'live.group.cannotHost' | transloco }}
                } @else if (!x.ready) {
                  {{ 'errors.LIVE_NOT_READY' | transloco }}
                } @else if (tooEarly()) {
                  {{ 'live.open.from' | transloco: { when: (x.opensAt | lxDate: when) } }}
                } @else if (tooLate()) {
                  {{ 'live.group.tooLate' | transloco }}
                } @else {
                  {{ 'live.open.devices' | transloco }}
                }
              </p>
              @if (mayOpen() && x.group.mode === 'BOTH' && !x.startedAt) {
                <p class="m-0 text-caption text-muted">{{ 'live.group.bothHint' | transloco }}</p>
              }
            </div>
            @if (mayOpen()) {
              @if (x.state === 'LIVE') {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  [loading]="busy() === 'end'"
                  (click)="end()"
                >
                  {{ 'live.room.end' | transloco }}
                </button>
              }
              <button
                appButton
                type="button"
                [variant]="x.state === 'ENDED' ? 'outline' : 'accent'"
                [loading]="busy() === 'start'"
                (click)="start()"
                data-start
              >
                <app-icon name="live" [size]="18" />{{ 'live.open.action.' + x.state | transloco }}
              </button>
            }
          </section>

          @if (x.startedAt) {
            <app-live-attendance [liveId]="x.id" [group]="true" [open]="x.state === 'LIVE'" />
          }
        }
      }
    </div>
  `,
})
export class GroupClassPage implements OnInit {
  private readonly api = inject(GroupLiveApi);

  /** Route parameter (component input binding). */
  readonly sessionId = input.required<string>();

  protected readonly when = { dateStyle: 'full', timeStyle: 'short' } as const;

  protected readonly session = signal<GroupLiveDetail | null>(null);
  protected readonly ticket = signal<LiveTicket | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal<'start' | 'end' | null>(null);

  /** Moves on so the "open" button appears at its time without a reload. */
  private readonly now = signal(Date.now());
  protected readonly tooEarly = computed(() => {
    const x = this.session();
    return !!x && x.state !== 'LIVE' && this.now() < Date.parse(x.opensAt);
  });
  protected readonly tooLate = computed(() => {
    const x = this.session();
    return !!x && x.state !== 'LIVE' && this.now() > Date.parse(x.closesAt);
  });
  protected readonly mayOpen = computed(() => {
    const x = this.session();
    return !!x?.canHost && x.ready && !this.tooEarly() && !this.tooLate();
  });

  protected readonly setSpeaker = (studentId: string, allowed: boolean) =>
    this.api.setSpeaker(this.sessionId(), studentId, allowed);

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 10_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(!this.session());
    this.loadError.set(null);
    try {
      this.session.set(await this.api.get(this.sessionId()));
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** Opens the session if needed, and takes the teacher in. */
  protected async start(): Promise<void> {
    await this.run('start', async () => {
      this.session.set(await this.api.start(this.sessionId()));
      this.ticket.set(await this.api.join(this.sessionId()));
    });
  }

  protected async end(): Promise<void> {
    await this.run('end', async () => {
      this.session.set(await this.api.end(this.sessionId()));
      this.ticket.set(null);
      this.notice.set('live.left.endedByYou');
    });
  }

  protected onLeft(why: LiveLeft): void {
    this.ticket.set(null);
    // Ending it from here says so itself.
    if (this.busy() !== 'end') this.notice.set(`live.leftHost.${why}`);
    void this.load();
  }

  private async run(what: 'start' | 'end', action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(what);
    this.actionError.set(null);
    this.notice.set(null);
    try {
      await action();
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
