import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { courseState, MAX_SCHEDULE_DAYS, type CourseDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME, cairoLocalToIso, isoToCairoLocal } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { CoursesApi } from './courses.api';

type Asking = 'schedule' | 'unpublish' | 'archive' | null;

/**
 * Where a course stands with students (M1.3) and the moves its state allows: publish now or at a
 * time (Egypt's clock), move a schedule, back to draft, archive, bring back. Needs
 * `content.lesson.publish`; others only read the state.
 */
@Component({
  selector: 'app-course-publish',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, Alert, Autofocus, Button, Icon],
  template: `
    <section
      class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
      [attr.aria-label]="'courses.publish.title' | transloco"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'courses.publish.title' | transloco }}</h2>
          <p class="num m-0 text-caption text-muted">
            @switch (state()) {
              @case ('SCHEDULED') {
                {{
                  'courses.publish.scheduledAt'
                    | transloco: { date: (course().publishAt | lxDate: when) }
                }}
              }
              @case ('PUBLISHED') {
                {{
                  'courses.publish.liveSince'
                    | transloco: { date: (course().publishAt | lxDate: when) }
                }}
              }
              @default {
                {{ 'courses.publish.state.' + state() | transloco }}
              }
            }
          </p>
        </div>

        @if (canPublish() && asking() === null) {
          <div class="flex flex-wrap gap-2">
            @switch (state()) {
              @case ('DRAFT') {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="publish()"
                >
                  {{ 'courses.publish.now' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  (click)="ask('schedule')"
                >
                  <app-icon name="clock" [size]="15" />{{ 'courses.publish.later' | transloco }}
                </button>
              }
              @case ('SCHEDULED') {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="publish()"
                >
                  {{ 'courses.publish.now' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  (click)="ask('schedule')"
                >
                  {{ 'courses.publish.move' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="ask('unpublish')"
                >
                  {{ 'courses.publish.cancelSchedule' | transloco }}
                </button>
              }
              @case ('PUBLISHED') {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  (click)="ask('unpublish')"
                >
                  {{ 'courses.publish.toDraft' | transloco }}
                </button>
                <button appButton type="button" variant="ghost" size="sm" (click)="ask('archive')">
                  {{ 'courses.publish.archive' | transloco }}
                </button>
              }
              @case ('ARCHIVED') {
                <button
                  appButton
                  type="button"
                  variant="ink"
                  size="sm"
                  [loading]="busy()"
                  (click)="publish()"
                >
                  {{ 'courses.publish.restore' | transloco }}
                </button>
              }
            }
          </div>
        }
      </div>

      @if (canPublish() && (state() === 'DRAFT' || state() === 'SCHEDULED')) {
        @if (!course().lessonCount) {
          <p class="m-0 text-caption text-accent-text">{{ 'courses.publish.empty' | transloco }}</p>
        } @else if (bare()) {
          <p class="num m-0 text-caption text-muted">
            {{ bare() | lxCount: 'courses.bareLessons' }}
          </p>
        }
      }

      @switch (asking()) {
        @case ('schedule') {
          <form
            class="flex flex-col gap-3 border-t border-line pt-3"
            (submit)="$event.preventDefault(); schedule()"
            novalidate
          >
            <label class="flex flex-col gap-1.5">
              <span class="text-caption font-medium">{{ 'courses.publish.when' | transloco }}</span>
              <input
                #whenBox
                appAutofocus
                type="datetime-local"
                class="lx-input num max-w-xs"
                dir="ltr"
                [min]="minLocal()"
                [max]="maxLocal()"
                [value]="localValue()"
                (input)="localValue.set(whenBox.value)"
                [attr.aria-invalid]="!!timeError() || null"
              />
              @if (timeError(); as key) {
                <span class="text-caption text-accent-text">{{ key | transloco }}</span>
              } @else {
                <span class="text-caption text-muted">{{
                  'courses.publish.cairoHint' | transloco
                }}</span>
              }
            </label>
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="submit"
                variant="accent"
                size="sm"
                [loading]="busy()"
                [disabled]="!!timeError() || !localValue()"
              >
                {{ 'courses.publish.confirmSchedule' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="asking.set(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </form>
        }
        @case ('unpublish') {
          <div class="flex flex-col gap-3 rounded-row bg-row p-3.5">
            <p class="m-0 text-caption">{{ 'courses.publish.confirm.unpublish' | transloco }}</p>
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="button"
                variant="ink"
                size="sm"
                [loading]="busy()"
                (click)="unpublish()"
              >
                {{
                  (state() === 'SCHEDULED'
                    ? 'courses.publish.cancelSchedule'
                    : 'courses.publish.toDraft'
                  ) | transloco
                }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="asking.set(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </div>
        }
        @case ('archive') {
          <div class="flex flex-col gap-3 rounded-row bg-row p-3.5">
            <p class="m-0 text-caption">{{ 'courses.publish.confirm.archive' | transloco }}</p>
            <div class="flex flex-wrap gap-2">
              <button
                appButton
                type="button"
                variant="ink"
                size="sm"
                [loading]="busy()"
                (click)="archive()"
              >
                {{ 'courses.publish.archive' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="asking.set(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </div>
        }
      }

      @if (shownError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
    </section>
  `,
})
export class CoursePublish {
  private readonly api = inject(CoursesApi);

  readonly course = input.required<CourseDetail>();
  readonly canPublish = input(false);
  /** The course after a change, for the page to show. */
  readonly changed = output<CourseDetail>();
  /** Someone else changed the course meanwhile: the page reloads it. */
  readonly stale = output();

  protected readonly when = CAIRO_DATE_TIME;
  protected readonly asking = signal<Asking>(null);
  protected readonly busy = signal(false);
  private readonly error = signal<{ code: string; key: string } | null>(null);
  /** The last failure; "no lessons" goes away once the course has some. */
  protected readonly shownError = computed(() => {
    const e = this.error();
    return e && !(e.code === 'COURSE_EMPTY' && this.course().lessonCount) ? e.key : null;
  });
  protected readonly localValue = signal('');

  private readonly now = signal(Date.now());
  protected readonly state = computed(() => courseState(this.course(), new Date(this.now())));
  /** Lessons with no ready video or file yet: published they would show empty. */
  protected readonly bare = computed(
    () =>
      this.course()
        .units.flatMap((u) => u.lessons)
        .filter((l) => l.kind === 'LESSON' && !l.media.some((m) => m.status === 'READY')).length,
  );
  protected readonly minLocal = computed(() => isoToCairoLocal(new Date(this.now())));
  protected readonly maxLocal = computed(() =>
    isoToCairoLocal(new Date(this.now() + MAX_SCHEDULE_DAYS * 86_400_000)),
  );
  protected readonly timeError = computed(() => {
    const local = this.localValue();
    if (!local) return null;
    const iso = cairoLocalToIso(local);
    if (!iso) return 'fields.INVALID';
    const at = Date.parse(iso);
    if (at <= this.now()) return 'courses.publish.pastTime';
    if (at > this.now() + MAX_SCHEDULE_DAYS * 86_400_000) return 'courses.publish.tooLate';
    return null;
  });

  constructor() {
    // A scheduled course turns live on its own; keep the state and the limits current.
    const timer = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected ask(what: Asking): void {
    this.error.set(null);
    if (what === 'schedule') {
      const current = this.course().publishAt;
      // Tomorrow at 19:00 Cairo time is a usual class time; a scheduled course keeps its time.
      const tomorrow = isoToCairoLocal(new Date(Date.now() + 86_400_000)).slice(0, 10);
      this.localValue.set(
        this.state() === 'SCHEDULED' && current ? isoToCairoLocal(current) : `${tomorrow}T19:00`,
      );
    }
    this.asking.set(what);
  }

  protected publish(): Promise<void> {
    return this.run(() => this.api.publish(this.course().id, this.course().version));
  }

  protected schedule(): Promise<void> {
    const iso = cairoLocalToIso(this.localValue());
    if (!iso || this.timeError()) return Promise.resolve();
    return this.run(() => this.api.publish(this.course().id, this.course().version, iso));
  }

  protected unpublish(): Promise<void> {
    return this.run(() => this.api.unpublish(this.course().id, this.course().version));
  }

  protected archive(): Promise<void> {
    return this.run(() => this.api.archive(this.course().id, this.course().version));
  }

  private async run(call: () => Promise<CourseDetail>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed.emit(await call());
      this.asking.set(null);
      this.now.set(Date.now());
    } catch (e) {
      const error = toApiError(e);
      this.error.set({ code: error.code, key: error.messageKey });
      if (error.code === 'VERSION_CONFLICT' || error.code === 'COURSE_STATUS_CONFLICT') {
        this.asking.set(null);
        this.stale.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }
}
