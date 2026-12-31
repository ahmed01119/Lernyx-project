import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import type { StudentAssistantState } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { AssistantApi } from './assistant.api';

/**
 * Stopping the assistant for one student (M10.4a, D122), on the student's page. Shows only where
 * the owner turned the assistant on.
 */
@Component({
  selector: 'app-student-assistant',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  host: { class: 'block empty:hidden' },
  template: `
    @if (state(); as s) {
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">{{ 'assistant.title' | transloco }}</h2>
        <p class="m-0 text-caption" [class.text-muted]="!s.stopped">
          {{ (s.stopped ? 'assistant.student.stopped' : 'assistant.student.allowed') | transloco }}
        </p>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        @if (isOwner()) {
          <button
            appButton
            type="button"
            size="sm"
            class="self-start"
            [variant]="s.stopped ? 'ink' : 'outline'"
            [loading]="busy()"
            (click)="stop(!s.stopped)"
          >
            {{ (s.stopped ? 'assistant.student.allow' : 'assistant.student.stop') | transloco }}
          </button>
        }
      </section>
    }
  `,
})
export class StudentAssistant {
  private readonly api = inject(AssistantApi);

  readonly studentId = input.required<string>();
  readonly isOwner = input(false);
  protected readonly state = signal<StudentAssistantState | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.state.set(null);
      void this.api.ofStudent(id).then(
        (s) => id === this.studentId() && this.state.set(s.enabled ? s : null),
        () => undefined,
      );
    });
  }

  protected async stop(stopped: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.stop(this.studentId(), stopped);
      this.state.update((s) => s && { ...s, stopped });
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
