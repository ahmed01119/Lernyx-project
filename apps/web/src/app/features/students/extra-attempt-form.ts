import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { EXTRA_ATTEMPT_LIMITS, type ExtraAttempt } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { cairoLocalToIso } from '../../core/i18n/cairo-time';
import { Button } from '../../shared/ui/button';
import { StudentPageApi } from './student-page.api';

/**
 * Gives one student extra attempts at an exam (M4.4b, D94): how many, a closing time of their own
 * when the exam has closed, and the reason, kept in the team's activity.
 */
@Component({
  selector: 'app-extra-attempt-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button],
  host: { class: 'block' },
  template: `
    <form
      class="flex flex-col gap-3 rounded-row bg-card p-3 ring-1 ring-line"
      (submit)="$event.preventDefault(); save()"
    >
      <div class="flex flex-col gap-0.5">
        <h3 class="m-0 text-caption font-semibold">{{ 'extraAttempt.title' | transloco }}</h3>
        <span class="text-tag text-muted"
          ><bdi>{{ examTitle() }}</bdi></span
        >
      </div>
      <div class="flex flex-wrap gap-3">
        <label class="flex flex-col gap-1 text-caption">
          <span class="text-muted">{{ 'extraAttempt.attempts' | transloco }}</span>
          <select
            class="lx-input num w-24"
            [value]="attempts()"
            (change)="attempts.set(+$any($event.target).value)"
          >
            @for (n of counts; track n) {
              <option [value]="n">{{ n }}</option>
            }
          </select>
        </label>
        <label class="flex flex-col gap-1 text-caption">
          <span class="text-muted">{{ 'extraAttempt.closesAt' | transloco }}</span>
          <input
            type="datetime-local"
            class="lx-input num max-w-64"
            dir="ltr"
            [value]="closesAt()"
            (input)="closesAt.set($any($event.target).value)"
          />
        </label>
      </div>
      <p class="m-0 text-tag text-muted">{{ 'extraAttempt.closesHint' | transloco }}</p>
      <textarea
        class="lx-input min-h-16 py-2"
        rows="2"
        required
        [maxLength]="limits.reason"
        [placeholder]="'extraAttempt.reasonPlaceholder' | transloco"
        [attr.aria-label]="'extraAttempt.reason' | transloco"
        [value]="reason()"
        (input)="reason.set($any($event.target).value)"
      ></textarea>
      @if (error(); as e) {
        <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
      }
      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" size="sm" [disabled]="!reason().trim()" [loading]="busy()">
          {{ 'extraAttempt.save' | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class ExtraAttemptForm {
  private readonly api = inject(StudentPageApi);

  readonly studentId = input.required<string>();
  readonly examId = input.required<string>();
  readonly examTitle = input('');
  readonly granted = output<ExtraAttempt>();
  readonly cancelled = output<void>();

  protected readonly limits = EXTRA_ATTEMPT_LIMITS;
  protected readonly counts = Array.from(
    { length: EXTRA_ATTEMPT_LIMITS.perGrant },
    (_, i) => i + 1,
  );
  protected readonly attempts = signal(1);
  protected readonly closesAt = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const given = await this.api.grantAttempts(this.examId(), {
        studentId: this.studentId(),
        attempts: this.attempts(),
        closesAt: this.closesAt() ? cairoLocalToIso(this.closesAt()) : null,
        reason: this.reason().trim(),
      });
      this.granted.emit(given);
    } catch (err) {
      const e = toApiError(err);
      this.error.set(e.fieldCode('closesAt') ? 'extraAttempt.closesError' : e.messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
