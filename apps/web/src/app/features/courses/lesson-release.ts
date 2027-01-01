import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  LESSON_VISIBILITIES,
  MAX_SCHEDULE_DAYS,
  type LessonOutline,
  type LessonVisibility,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { cairoLocalToIso, isoToCairoLocal } from '../../core/i18n/cairo-time';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { CoursesApi } from './courses.api';

/**
 * When a lesson reaches students (M1.3): with the course, at its own time (Egypt's clock), or
 * hidden; and whether anyone may watch it free before buying. Saved with its own button.
 */
@Component({
  selector: 'app-lesson-release',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  template: `
    <form
      class="flex flex-col gap-3 border-t border-line pt-3"
      (submit)="$event.preventDefault(); save()"
      novalidate
    >
      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-1.5 p-0 text-caption font-medium">
          {{ words() + 'title' | transloco }}
        </legend>
        <div class="flex flex-wrap gap-2" role="radiogroup">
          @for (v of visibilities; track v) {
            <label
              class="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-caption has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink"
            >
              <input
                type="radio"
                class="sr-only"
                [name]="'visibility-' + lesson().id"
                [value]="v"
                [checked]="visibility() === v"
                (change)="pick(v)"
              />
              {{ 'courses.release.visibility.' + v | transloco }}
            </label>
          }
        </div>
        @if (visibility() === 'SCHEDULED') {
          <label class="flex flex-col gap-1.5">
            <span class="text-caption text-muted">{{ words() + 'when' | transloco }}</span>
            <input
              #whenBox
              type="datetime-local"
              class="lx-input num max-w-xs"
              dir="ltr"
              [value]="localValue()"
              [max]="maxLocal"
              (input)="localValue.set(whenBox.value)"
              [attr.aria-invalid]="!!timeError() || null"
            />
            <span class="text-caption" [class]="timeError() ? 'text-accent-text' : 'text-muted'">
              {{ timeError() ?? 'courses.publish.cairoHint' | transloco }}
            </span>
          </label>
        } @else {
          <span class="text-caption text-muted">{{
            words() + 'hint.' + visibility() | transloco
          }}</span>
        }
      </fieldset>

      <label class="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          class="mt-0.5 size-4 accent-current"
          [checked]="free()"
          (change)="free.set($any($event.target).checked)"
        />
        <span class="flex flex-col">
          <span class="text-caption font-medium">{{ words() + 'free' | transloco }}</span>
          <span class="text-caption text-muted">{{ words() + 'freeHint' | transloco }}</span>
        </span>
      </label>

      @if (error(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      <div class="flex items-center gap-3">
        <button
          appButton
          type="submit"
          variant="outline"
          size="sm"
          [loading]="busy()"
          [done]="saved()"
          [disabled]="!!timeError()"
        >
          {{ 'courses.release.save' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class LessonRelease implements OnInit {
  private readonly api = inject(CoursesApi);

  readonly lesson = input.required<LessonOutline>();
  /** An exam says "exam" where a lesson says "lesson" (M3.1); an assignment, "assignment" (M3.5); a class, "class". */
  protected readonly words = computed(
    () =>
      ({
        LESSON: 'courses.release.',
        EXAM: 'exams.release.',
        ASSIGNMENT: 'assignments.release.',
        LIVE: 'live.release.',
      })[this.lesson().kind],
  );
  /** The lesson after saving. */
  readonly released = output<LessonOutline>();
  /** Someone else changed the lesson meanwhile: the page reloads the course. */
  readonly stale = output();

  protected readonly visibilities = LESSON_VISIBILITIES;
  protected readonly visibility = signal<LessonVisibility>('WITH_COURSE');
  protected readonly localValue = signal('');
  protected readonly free = signal(false);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly maxLocal = isoToCairoLocal(
    new Date(Date.now() + MAX_SCHEDULE_DAYS * 86_400_000),
  );

  ngOnInit(): void {
    const l = this.lesson();
    this.visibility.set(l.visibility);
    this.free.set(l.isFreePreview);
    if (l.releaseAt) this.localValue.set(isoToCairoLocal(l.releaseAt));
  }

  protected pick(v: LessonVisibility): void {
    this.visibility.set(v);
    this.saved.set(false);
    if (v === 'SCHEDULED' && !this.localValue()) {
      const tomorrow = isoToCairoLocal(new Date(Date.now() + 86_400_000)).slice(0, 10);
      this.localValue.set(`${tomorrow}T19:00`);
    }
  }

  protected timeError(): string | null {
    if (this.visibility() !== 'SCHEDULED') return null;
    const iso = cairoLocalToIso(this.localValue());
    if (!iso) return 'fields.REQUIRED';
    if (Date.parse(iso) > Date.now() + MAX_SCHEDULE_DAYS * 86_400_000) {
      return 'courses.publish.tooLate';
    }
    return null;
  }

  protected async save(): Promise<void> {
    if (this.busy() || this.timeError()) return;
    this.busy.set(true);
    this.saved.set(false);
    this.error.set(null);
    try {
      const visibility = this.visibility();
      const releaseAt =
        visibility === 'SCHEDULED' ? (cairoLocalToIso(this.localValue()) ?? undefined) : undefined;
      const lesson = await this.api.releaseLesson(this.lesson().id, this.lesson().version, {
        visibility,
        releaseAt,
        isFreePreview: this.free(),
      });
      this.saved.set(true);
      this.released.emit(lesson);
    } catch (e) {
      const error = toApiError(e);
      this.error.set(error.messageKey);
      if (error.code === 'VERSION_CONFLICT') this.stale.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
