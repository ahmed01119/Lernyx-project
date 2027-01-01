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
import { ASSISTANT_LIMITS, type LessonOutline, type LessonText } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { AssistantApi } from './assistant.api';

/**
 * The text the student's assistant explains a lesson from (M10.4a, D122), in the course editor.
 * Saved with its own button; empty means the assistant is not offered on the lesson.
 */
@Component({
  selector: 'app-lesson-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe, Alert, Button],
  host: { class: 'block empty:hidden' },
  template: `
    @if (text(); as t) {
      <form
        class="flex flex-col gap-2 border-t border-line pt-3"
        (submit)="$event.preventDefault(); save()"
        novalidate
      >
        <label class="text-caption font-medium" [attr.for]="'ai-text-' + lesson().id">{{
          'assistant.text.title' | transloco
        }}</label>
        <span class="text-caption text-muted">{{ 'assistant.text.hint' | transloco }}</span>
        @if (!t.enabled) {
          <span class="text-caption text-muted">{{ 'assistant.text.notOn' | transloco }}</span>
        }
        <textarea
          #box
          class="lx-input"
          rows="7"
          dir="auto"
          [id]="'ai-text-' + lesson().id"
          [maxLength]="max"
          [value]="body()"
          [placeholder]="'assistant.text.placeholder' | transloco"
          (input)="body.set(box.value); saved.set(false)"
        ></textarea>
        <span class="num flex flex-wrap justify-between gap-x-3 text-tag text-muted">
          <span>
            @if (t.updatedAt) {
              {{ 'assistant.text.by' | transloco: { date: (t.updatedAt | lxDate) } }}
              <bdi>{{ t.by }}</bdi>
            }
          </span>
          <span>{{ body().length | lxNumber }} / {{ max | lxNumber }}</span>
        </span>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        <button
          appButton
          type="submit"
          variant="outline"
          size="sm"
          class="self-start"
          [loading]="busy()"
          [done]="saved()"
          [disabled]="!changed()"
        >
          {{ 'assistant.text.save' | transloco }}
        </button>
      </form>
    }
  `,
})
export class LessonTextForm implements OnInit {
  private readonly api = inject(AssistantApi);

  readonly lesson = input.required<LessonOutline>();
  /** The lesson after saving. */
  readonly changedLesson = output<LessonOutline>();
  /** Someone else changed the lesson meanwhile: the page reloads the course. */
  readonly stale = output();

  protected readonly max = ASSISTANT_LIMITS.text;
  protected readonly text = signal<LessonText | null>(null);
  protected readonly body = signal('');
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly changed = computed(() => this.body().trim() !== (this.text()?.body ?? ''));

  ngOnInit(): void {
    void this.load().catch(() => undefined);
  }

  private async load(): Promise<void> {
    const text = await this.api.lessonText(this.lesson().id);
    this.text.set(text.available ? text : null);
    this.body.set(text.body);
  }

  protected async save(): Promise<void> {
    if (this.busy() || !this.changed()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const { id, version } = this.lesson();
      this.changedLesson.emit(await this.api.saveLessonText(id, version, this.body().trim()));
      await this.load();
      this.saved.set(true);
    } catch (e) {
      const error = toApiError(e);
      this.error.set(error.messageKey);
      if (error.code === 'VERSION_CONFLICT') this.stale.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
