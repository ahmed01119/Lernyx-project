import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  ANSWER_REVEALS,
  EXAM_LIMITS,
  examSettingsSchema,
  passMark,
  type AnswerReveal,
  type ExamDetail,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { cairoLocalToIso, isoToCairoLocal } from '../../core/i18n/cairo-time';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import type { ExamSettingsFields } from './exams.api';

/**
 * An exam's settings (M3.1): title, instructions, time limit, an optional window on Egypt's clock,
 * attempts, shuffling, and when students see the right answers. Checked with the shared rules.
 */
@Component({
  selector: 'app-exam-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button],
  template: `
    <form class="flex flex-col gap-5" (submit)="$event.preventDefault(); submit()" novalidate>
      <label class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'exams.title' | transloco }}</span>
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
        <span class="text-caption font-medium"
          >{{ 'exams.settings.instructions' | transloco }}
          <span class="font-normal text-muted">({{ 'common.optional' | transloco }})</span></span
        >
        <textarea
          class="lx-input"
          rows="3"
          maxlength="2000"
          [value]="instructions()"
          [disabled]="!canEdit()"
          [placeholder]="'exams.settings.instructionsHint' | transloco"
          (input)="instructions.set($any($event.target).value)"
        ></textarea>
      </label>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'exams.settings.duration' | transloco }}</span>
          <label class="flex cursor-pointer items-center gap-2 text-caption">
            <input
              type="checkbox"
              class="size-4 accent-current"
              [checked]="timed()"
              [disabled]="!canEdit()"
              (change)="timed.set($any($event.target).checked)"
            />
            {{ 'exams.settings.timed' | transloco }}
          </label>
          @if (timed()) {
            <span class="flex items-center gap-2">
              <input
                type="number"
                class="lx-input num w-28"
                dir="ltr"
                min="1"
                [attr.max]="limits.durationMinutes"
                [value]="minutes()"
                [disabled]="!canEdit()"
                [attr.aria-label]="'exams.settings.minutes' | transloco"
                (input)="minutes.set(+$any($event.target).value)"
                [attr.aria-invalid]="!!error('durationMinutes') || null"
              />
              <span class="text-caption text-muted">{{
                'exams.settings.minutes' | transloco
              }}</span>
            </span>
            @if (error('durationMinutes')) {
              <span class="text-caption text-accent-text">{{
                'exams.settings.durationError' | transloco: { max: limits.durationMinutes }
              }}</span>
            }
          } @else {
            <span class="text-caption text-muted">{{
              'exams.settings.untimedHint' | transloco
            }}</span>
          }
        </div>

        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'exams.settings.attempts' | transloco }}</span>
          <select
            class="lx-input num w-28"
            [disabled]="!canEdit()"
            (change)="attempts.set(+$any($event.target).value)"
          >
            @for (n of attemptChoices; track n) {
              <option [value]="n" [selected]="n === attempts()">{{ n }}</option>
            }
          </select>
          <span class="text-caption text-muted">{{
            'exams.settings.attemptsHint' | transloco
          }}</span>
        </label>
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'exams.settings.pass' | transloco }}</span>
        <label class="flex cursor-pointer items-center gap-2 text-caption">
          <input
            type="checkbox"
            class="size-4 accent-current"
            [checked]="hasPass()"
            [disabled]="!canEdit()"
            (change)="hasPass.set($any($event.target).checked)"
          />
          {{ 'exams.settings.hasPass' | transloco }}
        </label>
        @if (hasPass()) {
          <span class="flex items-center gap-2">
            <input
              type="number"
              class="lx-input num w-28"
              dir="ltr"
              min="1"
              max="100"
              [value]="passPercent()"
              [disabled]="!canEdit()"
              [attr.aria-label]="'exams.settings.pass' | transloco"
              (input)="passPercent.set(+$any($event.target).value)"
              [attr.aria-invalid]="!!error('passPercent') || null"
            />
            <span class="text-caption text-muted">%</span>
            @if (passMarks() !== null) {
              <span class="num text-caption text-muted">{{
                'exams.settings.passMarks'
                  | transloco: { n: passMarks(), total: exam().totalPoints }
              }}</span>
            }
          </span>
          @if (error('passPercent')) {
            <span class="text-caption text-accent-text">{{
              'exams.settings.passError' | transloco
            }}</span>
          }
        } @else {
          <span class="text-caption text-muted">{{ 'exams.settings.noPassHint' | transloco }}</span>
        }
      </div>

      <!-- After a video of the lesson before it (M3.4b). -->
      @if (exam().videoChoices; as choices) {
        @if (choices.videos.length > 1 || afterMediaId()) {
          <label class="flex flex-col gap-1.5">
            <span class="text-caption font-medium">{{ 'exams.settings.after' | transloco }}</span>
            <select
              class="lx-input"
              [disabled]="!canEdit()"
              (change)="afterMediaId.set($any($event.target).value || null)"
              [attr.aria-invalid]="!!error('afterMediaId') || null"
            >
              <option value="" [selected]="!afterMediaId()">
                {{ 'exams.settings.afterLesson' | transloco: { title: choices.lessonTitle } }}
              </option>
              @for (v of choices.videos; track v.id) {
                <option [value]="v.id" [selected]="v.id === afterMediaId()">
                  {{ 'exams.settings.afterPart' | transloco: { n: v.part, name: v.fileName } }}
                </option>
              }
            </select>
            <span class="text-caption text-muted">{{
              'exams.settings.afterHint' | transloco
            }}</span>
            @if (error('afterMediaId')) {
              <span class="text-caption text-accent-text">{{
                'exams.settings.afterError' | transloco
              }}</span>
            }
          </label>
        }
      }

      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-1.5 p-0 text-caption font-medium">
          {{ 'exams.settings.window' | transloco }}
          <span class="font-normal text-muted">({{ 'common.optional' | transloco }})</span>
        </legend>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="flex flex-col gap-1.5">
            <span class="text-caption text-muted">{{ 'exams.settings.opensAt' | transloco }}</span>
            <input
              type="datetime-local"
              class="lx-input num"
              dir="ltr"
              [value]="opens()"
              [disabled]="!canEdit()"
              (input)="opens.set($any($event.target).value)"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-caption text-muted">{{ 'exams.settings.closesAt' | transloco }}</span>
            <input
              type="datetime-local"
              class="lx-input num"
              dir="ltr"
              [value]="closes()"
              [disabled]="!canEdit()"
              (input)="closes.set($any($event.target).value)"
              [attr.aria-invalid]="!!error('closesAt') || null"
            />
          </label>
        </div>
        <span
          class="text-caption"
          [class]="error('closesAt') ? 'text-accent-text' : 'text-muted'"
          >{{
            (error('closesAt') ? 'exams.settings.closesBeforeOpens' : 'exams.settings.windowHint')
              | transloco
          }}</span
        >
      </fieldset>

      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-1.5 p-0 text-caption font-medium">
          {{ 'exams.settings.shuffle' | transloco }}
        </legend>
        <label class="flex cursor-pointer items-center gap-2 text-caption">
          <input
            type="checkbox"
            class="size-4 accent-current"
            [checked]="shuffleQuestions()"
            [disabled]="!canEdit()"
            (change)="shuffleQuestions.set($any($event.target).checked)"
          />
          {{ 'exams.settings.shuffleQuestions' | transloco }}
        </label>
        <label class="flex cursor-pointer items-center gap-2 text-caption">
          <input
            type="checkbox"
            class="size-4 accent-current"
            [checked]="shuffleOptions()"
            [disabled]="!canEdit()"
            (change)="shuffleOptions.set($any($event.target).checked)"
          />
          {{ 'exams.settings.shuffleOptions' | transloco }}
        </label>
      </fieldset>

      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-1.5 p-0 text-caption font-medium">
          {{ 'exams.settings.reveal' | transloco }}
        </legend>
        @for (r of reveals; track r) {
          <label
            class="flex cursor-pointer items-start gap-2.5 rounded-row border border-line p-3 has-checked:border-ink"
          >
            <input
              type="radio"
              class="mt-0.5 size-4 accent-current"
              name="reveal"
              [checked]="reveal() === r"
              [disabled]="!canEdit()"
              (change)="reveal.set(r)"
            />
            <span class="flex flex-col">
              <span class="text-caption font-medium">{{ 'exams.reveal.' + r | transloco }}</span>
              <span class="text-caption text-muted">{{
                'exams.reveal.hint.' + r | transloco
              }}</span>
            </span>
          </label>
        }
        @if (reveal() === 'AFTER_CLOSE' && !closes()) {
          <app-alert tone="info">{{ 'exams.reveal.needsClose' | transloco }}</app-alert>
        }
      </fieldset>

      @if (serverError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      @if (canEdit()) {
        <div>
          <button appButton type="submit" variant="accent" [loading]="busy()" [done]="saved()">
            {{ 'exams.settings.save' | transloco }}
          </button>
        </div>
      }
    </form>
  `,
})
export class ExamSettings implements OnInit {
  readonly exam = input.required<ExamDetail>();
  readonly canEdit = input(true);
  readonly busy = input(false);
  readonly saved = input(false);
  readonly serverErrors = input<Record<string, string>>({});
  readonly serverError = input<string | null>(null);
  readonly save = output<ExamSettingsFields>();

  protected readonly limits = EXAM_LIMITS;
  protected readonly reveals = ANSWER_REVEALS;
  protected readonly attemptChoices = Array.from({ length: EXAM_LIMITS.attempts }, (_, i) => i + 1);

  protected readonly title = signal('');
  protected readonly instructions = signal('');
  protected readonly timed = signal(false);
  protected readonly minutes = signal(30);
  protected readonly attempts = signal(1);
  protected readonly opens = signal('');
  protected readonly closes = signal('');
  protected readonly shuffleQuestions = signal(false);
  protected readonly shuffleOptions = signal(false);
  protected readonly reveal = signal<AnswerReveal>('AFTER_CLOSE');
  protected readonly hasPass = signal(false);
  protected readonly passPercent = signal(50);
  protected readonly afterMediaId = signal<string | null>(null);
  /** Marks needed with the current questions. */
  protected readonly passMarks = computed(() =>
    this.exam().totalPoints ? passMark(this.exam().totalPoints, this.passPercent()) : null,
  );
  private readonly checked = signal(false);

  private readonly fields = computed<ExamSettingsFields>(() => ({
    title: this.title(),
    instructions: this.instructions(),
    durationMinutes: this.timed() ? this.minutes() : null,
    opensAt: this.opens() ? cairoLocalToIso(this.opens()) : null,
    closesAt: this.closes() ? cairoLocalToIso(this.closes()) : null,
    maxAttempts: this.attempts(),
    shuffleQuestions: this.shuffleQuestions(),
    shuffleOptions: this.shuffleOptions(),
    reveal: this.reveal(),
    passPercent: this.hasPass() ? this.passPercent() : null,
    afterMediaId: this.afterMediaId(),
  }));

  private readonly clientErrors = computed<Record<string, string>>(() => {
    if (!this.checked()) return {};
    const result = examSettingsSchema.safeParse({ ...this.fields(), version: 1 });
    const errors: Record<string, string> = {};
    for (const issue of result.success ? [] : result.error.issues) {
      errors[String(issue.path[0] ?? '')] ??= issue.message;
    }
    return errors;
  });

  ngOnInit(): void {
    const e = this.exam();
    this.title.set(e.item.title);
    this.instructions.set(e.instructions);
    this.timed.set(e.durationMinutes !== null);
    if (e.durationMinutes) this.minutes.set(e.durationMinutes);
    this.attempts.set(e.maxAttempts);
    this.opens.set(e.opensAt ? isoToCairoLocal(e.opensAt) : '');
    this.closes.set(e.closesAt ? isoToCairoLocal(e.closesAt) : '');
    this.shuffleQuestions.set(e.shuffleQuestions);
    this.shuffleOptions.set(e.shuffleOptions);
    this.reveal.set(e.reveal);
    this.hasPass.set(e.passPercent !== null);
    if (e.passPercent) this.passPercent.set(e.passPercent);
    this.afterMediaId.set(e.afterMediaId);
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
