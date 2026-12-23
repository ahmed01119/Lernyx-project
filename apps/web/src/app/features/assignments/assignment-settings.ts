import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { ASSIGNMENT_LIMITS, type AssignmentDetail, assignmentSettingsSchema } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { cairoLocalToIso, isoToCairoLocal } from '../../core/i18n/cairo-time';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import type { AssignmentSettingsFields } from './assignments.api';

/**
 * An assignment's settings (M3.5a): title, what to do, its marks, an optional due time on Egypt's
 * clock, and whether late hand-ins are still taken. Checked with the shared rules.
 */
@Component({
  selector: 'app-assignment-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  template: `
    <form class="flex flex-col gap-5" (submit)="$event.preventDefault(); submit()" novalidate>
      <label class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'assignments.title' | transloco }}</span>
        <input
          class="lx-input"
          maxlength="120"
          [value]="title()"
          [disabled]="!canEdit()"
          (input)="title.set($any($event.target).value)"
          [attr.aria-invalid]="!!error('title') || null"
        />
        @if (error('title'); as code) {
          <span class="text-caption text-accent-text">{{ 'fields.' + code | transloco }}</span>
        }
      </label>

      <label class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'assignments.settings.task' | transloco }}</span>
        <textarea
          class="lx-input"
          rows="4"
          [maxLength]="limits.instructions"
          [value]="instructions()"
          [disabled]="!canEdit()"
          [placeholder]="'assignments.settings.taskHint' | transloco"
          (input)="instructions.set($any($event.target).value)"
          [attr.aria-invalid]="!!error('instructions') || null"
        ></textarea>
        @if (error('instructions'); as code) {
          <span class="text-caption text-accent-text">{{ 'fields.' + code | transloco }}</span>
        }
      </label>

      <label class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'assignments.settings.marks' | transloco }}</span>
        <input
          type="number"
          class="lx-input num w-28"
          dir="ltr"
          min="1"
          [attr.max]="limits.maxScore"
          [value]="maxScore()"
          [disabled]="!canEdit()"
          (input)="maxScore.set(+$any($event.target).value)"
          [attr.aria-invalid]="!!error('maxScore') || null"
        />
        <span
          class="text-caption"
          [class]="error('maxScore') ? 'text-accent-text' : 'text-muted'"
          >{{ 'assignments.settings.marksHint' | transloco: { max: limits.maxScore } }}</span
        >
      </label>

      <div class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'assignments.settings.due' | transloco }}</span>
        <label class="flex cursor-pointer items-center gap-2 text-caption">
          <input
            type="checkbox"
            class="lx-checkbox"
            [checked]="hasDue()"
            [disabled]="!canEdit()"
            (change)="hasDue.set($any($event.target).checked)"
          />
          {{ 'assignments.settings.hasDue' | transloco }}
        </label>
        @if (hasDue()) {
          <input
            type="datetime-local"
            class="lx-input num max-w-64"
            dir="ltr"
            [value]="due()"
            [disabled]="!canEdit()"
            [attr.aria-label]="'assignments.settings.due' | transloco"
            (input)="due.set($any($event.target).value)"
            [attr.aria-invalid]="!!error('dueAt') || null"
          />
          @if (error('dueAt')) {
            <span class="text-caption text-accent-text">{{
              'assignments.settings.dueError' | transloco
            }}</span>
          }
          <label class="mt-1 flex cursor-pointer items-start gap-2 text-caption">
            <input
              type="checkbox"
              class="lx-checkbox mt-0.5"
              [checked]="acceptLate()"
              [disabled]="!canEdit()"
              (change)="acceptLate.set($any($event.target).checked)"
            />
            <span class="flex flex-col">
              <span>{{ 'assignments.settings.acceptLate' | transloco }}</span>
              <span class="text-muted">{{
                (acceptLate()
                  ? 'assignments.settings.acceptLateHint'
                  : 'assignments.settings.closedLateHint'
                ) | transloco
              }}</span>
            </span>
          </label>
        } @else {
          <span class="text-caption text-muted">{{
            'assignments.settings.noDueHint' | transloco
          }}</span>
        }
      </div>

      <p class="m-0 rounded-row bg-row px-4 py-3 text-caption text-muted">
        {{
          'assignments.settings.filesNote'
            | transloco: { n: limits.files, mb: limits.fileBytes / 1024 / 1024 }
        }}
      </p>

      @if (serverError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      @if (canEdit()) {
        <div>
          <button appButton type="submit" variant="accent" [loading]="busy()" [done]="saved()">
            {{ 'assignments.settings.save' | transloco }}
          </button>
        </div>
      }
    </form>
  `,
})
export class AssignmentSettings implements OnInit {
  readonly assignment = input.required<AssignmentDetail>();
  readonly canEdit = input(true);
  readonly busy = input(false);
  readonly saved = input(false);
  readonly serverErrors = input<Record<string, string>>({});
  readonly serverError = input<string | null>(null);
  readonly save = output<AssignmentSettingsFields>();

  protected readonly limits = ASSIGNMENT_LIMITS;
  protected readonly title = signal('');
  protected readonly instructions = signal('');
  protected readonly maxScore = signal(10);
  protected readonly hasDue = signal(false);
  protected readonly due = signal('');
  protected readonly acceptLate = signal(true);

  private readonly checked = signal(false);
  private readonly fields = computed<AssignmentSettingsFields>(() => ({
    title: this.title(),
    instructions: this.instructions(),
    maxScore: this.maxScore(),
    dueAt: this.hasDue() && this.due() ? cairoLocalToIso(this.due()) : null,
    acceptLate: this.acceptLate(),
  }));
  private readonly clientErrors = computed<Record<string, string>>(() => {
    if (!this.checked()) return {};
    const errors: Record<string, string> = {};
    // A due time switched on needs a time.
    if (this.hasDue() && !this.due()) errors['dueAt'] = 'REQUIRED';
    const result = assignmentSettingsSchema.safeParse({ ...this.fields(), version: 1 });
    for (const issue of result.success ? [] : result.error.issues) {
      errors[String(issue.path[0] ?? '')] ??= issue.message;
    }
    return errors;
  });

  ngOnInit(): void {
    const a = this.assignment();
    this.title.set(a.item.title);
    this.instructions.set(a.instructions);
    this.maxScore.set(a.maxScore);
    this.hasDue.set(a.dueAt !== null);
    this.due.set(a.dueAt ? isoToCairoLocal(a.dueAt) : '');
    this.acceptLate.set(a.acceptLate);
  }

  protected error(field: string): string | null {
    return this.clientErrors()[field] ?? this.serverErrors()[field] ?? null;
  }

  protected submit(): void {
    this.checked.set(true);
    if (Object.keys(this.clientErrors()).length) return;
    this.save.emit(this.fields());
  }
}
