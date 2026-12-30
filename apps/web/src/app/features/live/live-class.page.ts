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
import { type LessonOutline, LIVE_LIMITS, type LiveDetail, type LiveTicket } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { cairoLocalToIso, isoToCairoLocal } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LessonRelease } from '../courses/lesson-release';
import { type LiveLeft, LiveRoom } from './live-room';
import { LiveAttendanceList } from './live-attendance';
import { LiveRecorder } from './live-recorder';
import { LiveApi } from './live.api';

/**
 * One live class of a course (M7.1), for the teacher: its time and settings, when it shows, and
 * the room itself. Reached from the course outline.
 */
@Component({
  selector: 'app-live-class-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    LessonRelease,
    LiveRoom,
    LiveAttendanceList,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="../.."
        class="flex items-center gap-1.5 self-start text-caption font-medium text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'exams.backToCourse' | transloco
        }}
      </a>

      @if (loading()) {
        <app-skeleton-rows [rows]="4" />
      } @else if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load()" />
      } @else if (live(); as x) {
        <header class="flex flex-wrap items-start gap-4">
          <span
            class="flex size-12 flex-none items-center justify-center rounded-full bg-row text-fg"
          >
            <app-icon name="live" [size]="22" />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <h1 class="m-0 text-kpi font-semibold break-words">
              <bdi>{{ x.item.title }}</bdi>
            </h1>
            <span class="truncate text-caption text-muted"
              ><bdi>{{ x.courseTitle }}</bdi> · <bdi>{{ x.unitTitle }}</bdi></span
            >
            <span class="num text-caption text-muted">
              @if (x.startsAt) {
                {{ x.startsAt | lxDate: when }} ·
              }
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
            [recordAs]="{ liveId: x.id, auto: x.record }"
            (left)="onLeft($event)"
            (end)="end()"
          />
        } @else {
          @if (canHost) {
            <section class="flex flex-wrap items-center gap-4 rounded-card bg-card p-5 shadow-card">
              <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <h2 class="m-0 text-body font-semibold">
                  {{ 'live.open.title.' + x.state | transloco }}
                </h2>
                <p class="num m-0 text-caption text-muted">
                  @if (!x.ready) {
                    {{ 'errors.LIVE_NOT_READY' | transloco }}
                  } @else if (!x.startsAt) {
                    {{ 'live.open.setTime' | transloco }}
                  } @else if (tooEarly()) {
                    {{ 'live.open.from' | transloco: { when: (x.opensAt | lxDate: when) } }}
                  } @else {
                    {{ 'live.open.devices' | transloco }}
                  }
                </p>
              </div>
              @if (x.ready && x.startsAt && !tooEarly()) {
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
                >
                  <app-icon name="live" [size]="18" />{{
                    'live.open.action.' + x.state | transloco
                  }}
                </button>
              }
            </section>
          }

          @if (recorder.busy()) {
            <app-alert tone="info">{{ 'live.recording.saving' | transloco }}</app-alert>
          } @else if (recorder.problem(); as p) {
            <app-alert>{{ p | transloco }}</app-alert>
          }
          @if (x.recording; as r) {
            <section class="flex flex-wrap items-center gap-4 rounded-card bg-card p-5 shadow-card">
              <span
                class="flex size-10 flex-none items-center justify-center rounded-full bg-row text-fg"
              >
                <app-icon name="play" [size]="18" />
              </span>
              <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <h2 class="m-0 text-body font-semibold">
                  {{ 'live.recording.ready' | transloco }}
                </h2>
                <p class="num m-0 text-caption text-muted">
                  <bdi>{{ r.title }}</bdi> · {{ r.parts | lxCount: 'live.recording.parts' }} ·
                  {{ minutesOf(r.durationSeconds) | lxCount: 'live.minutes' }}
                </p>
                <p class="m-0 text-caption text-muted">
                  {{ (r.hidden ? 'live.recording.hidden' : 'live.recording.shown') | transloco }}
                </p>
              </div>
              <a appButton variant="outline" routerLink="../..">{{
                'live.recording.open' | transloco
              }}</a>
            </section>
          }

          @if (canSeeStudents && x.startedAt) {
            <app-live-attendance [liveId]="x.id" [open]="x.state === 'LIVE'" />
          }

          <section class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
            <form
              class="flex flex-col gap-5 rounded-card bg-card p-5 shadow-card"
              (submit)="$event.preventDefault(); save()"
              novalidate
            >
              <label class="flex flex-col gap-1.5">
                <span class="text-caption font-medium">{{ 'live.title' | transloco }}</span>
                <input
                  class="lx-input"
                  maxlength="120"
                  [value]="title()"
                  [disabled]="!canEdit"
                  (input)="title.set($any($event.target).value)"
                  [attr.aria-invalid]="!!errors()['title'] || null"
                />
                @if (errors()['title']; as code) {
                  <span class="text-caption text-accent-text">{{
                    'fields.' + code | transloco
                  }}</span>
                }
              </label>

              <div class="flex flex-wrap gap-5">
                <label class="flex flex-col gap-1.5">
                  <span class="text-caption font-medium">{{
                    'live.settings.time' | transloco
                  }}</span>
                  <input
                    type="datetime-local"
                    class="lx-input num max-w-64"
                    dir="ltr"
                    [value]="time()"
                    [disabled]="!canEdit || x.timeLocked"
                    (input)="time.set($any($event.target).value)"
                    [attr.aria-invalid]="!!errors()['startsAt'] || null"
                  />
                </label>
                <label class="flex flex-col gap-1.5">
                  <span class="text-caption font-medium">{{
                    'live.settings.minutes' | transloco
                  }}</span>
                  <input
                    type="number"
                    class="lx-input num w-28"
                    dir="ltr"
                    [attr.min]="limits.minMinutes"
                    [attr.max]="limits.maxMinutes"
                    [value]="minutes()"
                    [disabled]="!canEdit"
                    (input)="minutes.set(+$any($event.target).value)"
                    [attr.aria-invalid]="!!errors()['durationMinutes'] || null"
                  />
                </label>
              </div>
              @if (errors()['startsAt']) {
                <span class="-mt-3 text-caption text-accent-text">{{
                  'live.settings.timeError' | transloco
                }}</span>
              } @else if (errors()['durationMinutes']) {
                <span class="num -mt-3 text-caption text-accent-text">{{
                  'live.settings.minutesError'
                    | transloco: { min: limits.minMinutes, max: limits.maxMinutes }
                }}</span>
              } @else {
                <span class="-mt-3 text-caption text-muted">{{
                  (x.timeLocked ? 'live.settings.timeLocked' : 'live.settings.timeHint') | transloco
                }}</span>
              }

              <label class="flex items-start gap-3">
                <input
                  type="checkbox"
                  class="mt-0.5 size-4 accent-current"
                  [checked]="record()"
                  [disabled]="!canEdit"
                  (change)="record.set($any($event.target).checked)"
                />
                <span class="flex flex-col gap-0.5">
                  <span class="text-caption font-medium">{{
                    'live.recording.setting' | transloco
                  }}</span>
                  <span class="text-caption text-muted">{{
                    'live.recording.settingHint' | transloco
                  }}</span>
                </span>
              </label>

              <label class="flex flex-col gap-1.5">
                <span class="text-caption font-medium">{{
                  'live.settings.about' | transloco
                }}</span>
                <textarea
                  class="lx-input"
                  rows="4"
                  [maxLength]="limits.description"
                  [value]="description()"
                  [disabled]="!canEdit"
                  [placeholder]="'live.settings.aboutHint' | transloco"
                  (input)="description.set($any($event.target).value)"
                ></textarea>
              </label>

              @if (canEdit) {
                <div>
                  <button
                    appButton
                    type="submit"
                    variant="ink"
                    [loading]="busy() === 'save'"
                    [done]="saved()"
                  >
                    {{ 'live.settings.save' | transloco }}
                  </button>
                </div>
              }
            </form>
            @if (canPublish) {
              <div class="self-start rounded-card bg-card p-5 shadow-card">
                <app-lesson-release
                  [lesson]="x.item"
                  (released)="released($event)"
                  (stale)="load()"
                />
              </div>
            }
          </section>
        }
      }
    </div>
  `,
})
export class LiveClassPage implements OnInit {
  private readonly api = inject(LiveApi);
  private readonly workspace = inject(WorkspaceContext);

  /** Route parameter (component input binding). */
  readonly liveId = input.required<string>();

  protected readonly canEdit = this.workspace.can('content.course.edit');
  /** May give the class, without the right to edit the course. */
  protected readonly canHost = this.canEdit || this.workspace.can('live.session.manage');
  protected readonly canPublish = this.workspace.can('content.lesson.publish');
  protected readonly canSeeStudents = this.workspace.can('students.progress.view');
  protected readonly limits = LIVE_LIMITS;
  protected readonly when = { dateStyle: 'full', timeStyle: 'short' } as const;

  protected readonly live = signal<LiveDetail | null>(null);
  protected readonly ticket = signal<LiveTicket | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly busy = signal<'save' | 'start' | 'end' | null>(null);
  protected readonly saved = signal(false);

  protected readonly title = signal('');
  protected readonly description = signal('');
  protected readonly recorder = inject(LiveRecorder);
  protected readonly record = signal(false);
  protected readonly time = signal('');
  protected readonly minutes = signal<number>(LIVE_LIMITS.defaultMinutes);

  /** Moves on so the "open" button appears at its time without a reload. */
  private readonly now = signal(Date.now());
  protected readonly tooEarly = computed(() => {
    const opensAt = this.live()?.opensAt;
    return !!opensAt && this.now() < Date.parse(opensAt);
  });

  protected readonly setSpeaker = (studentId: string, allowed: boolean) =>
    this.api.setSpeaker(this.liveId(), studentId, allowed);

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 10_000);
    const kept = this.recorder.finished.subscribe((live) => {
      if (live.id === this.liveId()) this.live.set(live);
    });
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      kept.unsubscribe();
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(!this.live());
    this.loadError.set(null);
    try {
      this.fill(await this.api.get(this.liveId()));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** The class and its form as the server has them. */
  private fill(live: LiveDetail): void {
    this.live.set(live);
    this.title.set(live.item.title);
    this.description.set(live.description);
    this.time.set(live.startsAt ? isoToCairoLocal(live.startsAt) : '');
    this.minutes.set(live.durationMinutes);
    this.record.set(live.record);
  }

  protected async save(): Promise<void> {
    const live = this.live();
    if (!live || this.busy()) return;
    this.errors.set({});
    await this.run('save', async () => {
      // An untouched time goes back exactly as it was read.
      const same = live.startsAt && isoToCairoLocal(live.startsAt) === this.time();
      const startsAt = same ? live.startsAt : this.time() ? cairoLocalToIso(this.time()) : null;
      this.fill(
        await this.api.save(live.id, live.version, {
          title: this.title(),
          description: this.description(),
          startsAt,
          durationMinutes: this.minutes(),
          record: this.record(),
        }),
      );
      this.saved.set(true);
      setTimeout(() => this.saved.set(false), 2000);
    });
  }

  /** Opens the class if needed, and takes the teacher in. */
  protected async start(): Promise<void> {
    await this.run('start', async () => {
      this.live.set(await this.api.start(this.liveId()));
      this.ticket.set(await this.api.join(this.liveId()));
    });
  }

  protected async end(): Promise<void> {
    await this.run('end', async () => {
      this.live.set(await this.api.end(this.liveId()));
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

  protected minutesOf(seconds: number): number {
    return Math.max(1, Math.round(seconds / 60));
  }

  protected released(item: LessonOutline): void {
    this.live.update((x) => (x ? { ...x, item } : x));
  }

  private async run(what: 'save' | 'start' | 'end', action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(what);
    this.actionError.set(null);
    this.notice.set(null);
    try {
      await action();
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'VERSION_CONFLICT') {
        await this.load();
        this.notice.set('courses.changedElsewhere');
      } else if (error.fieldErrors.length) {
        this.errors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
      } else {
        this.actionError.set(error.messageKey);
      }
    } finally {
      this.busy.set(null);
    }
  }
}
