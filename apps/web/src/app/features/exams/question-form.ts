import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  type OnDestroy,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  EXAM_LIMITS,
  QUESTION_IMAGE_SOURCE_MAX_BYTES,
  QUESTION_KINDS,
  questionSchema,
  type ExamQuestion,
  type QuestionKind,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import type { QuestionFields } from './exams.api';

/** A new picture, the removal of the one there, or no change. */
export type ImageChange = File | 'remove' | null;

export interface QuestionSave {
  fields: QuestionFields;
  image: ImageChange;
}

interface Choice {
  body: string;
  isCorrect: boolean;
}

/**
 * Writes one question (M3.1): its kind, text, optional picture, choices or right answer, points,
 * and an explanation (for an essay, the model answer). Checked with the shared rules before it is
 * sent; the parent saves it and passes the server's field errors back.
 */
@Component({
  selector: 'app-question-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Alert, Button, Icon],
  template: `
    <form
      class="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card"
      (submit)="$event.preventDefault(); submit()"
      novalidate
    >
      <div class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'exams.q.kind' | transloco }}</span>
        <div class="flex flex-wrap gap-2" role="radiogroup">
          @for (k of kinds; track k) {
            <label
              class="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-caption has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink"
            >
              <input
                type="radio"
                class="sr-only"
                [name]="'kind-' + formId"
                [checked]="kind() === k"
                (change)="pickKind(k)"
              />
              {{ 'exams.kinds.' + k | transloco }}
            </label>
          }
        </div>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'exams.q.body' | transloco }}</span>
        <textarea
          class="lx-input"
          rows="3"
          [attr.maxlength]="limits.body"
          [value]="body()"
          (input)="body.set($any($event.target).value)"
          [attr.aria-invalid]="!!error('body') || null"
        ></textarea>
        @if (error('body'); as code) {
          <span class="text-caption text-accent-text">{{ 'fields.' + code | transloco }}</span>
        }
      </label>

      <!-- Picture: an equation, a drawing or a table. -->
      <div class="flex flex-wrap items-center gap-3">
        @if (preview(); as src) {
          <img
            [src]="src"
            alt=""
            class="max-h-40 max-w-full rounded-row border border-line bg-white object-contain"
          />
          <button appButton type="button" variant="ghost" size="sm" (click)="clearImage()">
            <app-icon name="trash" [size]="15" />{{ 'exams.q.removeImage' | transloco }}
          </button>
        }
        <label
          class="flex cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-caption font-medium hover:bg-row"
        >
          <app-icon name="image" [size]="15" />{{
            (preview() ? 'exams.q.changeImage' : 'exams.q.addImage') | transloco
          }}
          <input
            type="file"
            class="sr-only"
            accept="image/png,image/jpeg,image/webp"
            (change)="pickImage($event)"
          />
        </label>
        @if (imageError(); as key) {
          <span class="text-caption text-accent-text">{{ key | transloco }}</span>
        }
      </div>

      @if (kind() === 'SINGLE' || kind() === 'MULTIPLE') {
        <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
          <legend class="mb-1.5 p-0 text-caption font-medium">
            {{ 'exams.q.options' | transloco }}
            <span class="font-normal text-muted"
              >· {{ 'exams.q.markRight.' + kind() | transloco }}</span
            >
          </legend>
          @for (choice of choices(); track $index; let i = $index) {
            <div class="flex items-center gap-2">
              <label
                class="flex size-9 flex-none cursor-pointer items-center justify-center rounded-full border border-line has-checked:border-transparent has-checked:bg-positive has-checked:text-on-ink"
                [title]="'exams.q.right' | transloco"
              >
                <input
                  [type]="kind() === 'SINGLE' ? 'radio' : 'checkbox'"
                  class="sr-only"
                  [name]="'right-' + formId"
                  [checked]="choice.isCorrect"
                  (change)="markRight(i, $any($event.target).checked)"
                  [attr.aria-label]="'exams.q.rightN' | transloco: { n: i + 1 }"
                />
                <app-icon
                  name="check"
                  [size]="16"
                  [stroke]="2.4"
                  [class.invisible]="!choice.isCorrect"
                />
              </label>
              <input
                class="lx-input h-9 min-w-0 flex-1"
                [attr.maxlength]="limits.option"
                [value]="choice.body"
                [placeholder]="'exams.q.optionN' | transloco: { n: i + 1 }"
                [attr.aria-label]="'exams.q.optionN' | transloco: { n: i + 1 }"
                (input)="setChoice(i, $any($event.target).value)"
              />
              <button
                type="button"
                class="lx-icon-btn flex-none"
                [disabled]="choices().length <= limits.minOptions"
                [attr.aria-label]="'exams.q.removeOption' | transloco"
                [title]="'exams.q.removeOption' | transloco"
                (click)="removeChoice(i)"
              >
                <app-icon name="close" [size]="15" />
              </button>
            </div>
          }
          @if (choices().length < limits.maxOptions) {
            <button
              type="button"
              class="flex items-center gap-1.5 self-start rounded-full border-0 bg-transparent px-2 py-1 text-caption font-medium text-muted hover:bg-row hover:text-fg"
              (click)="addChoice()"
            >
              <app-icon name="plus" [size]="14" [stroke]="2.2" />{{
                'exams.q.addOption' | transloco
              }}
            </button>
          }
          @if (error('options'); as code) {
            <span class="text-caption text-accent-text">{{
              'exams.q.errors.' + code | transloco
            }}</span>
          }
        </fieldset>
      }

      @if (kind() === 'TRUE_FALSE') {
        <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
          <legend class="mb-1.5 p-0 text-caption font-medium">
            {{ 'exams.q.rightAnswer' | transloco }}
          </legend>
          <div class="flex gap-2" role="radiogroup">
            @for (value of [true, false]; track value) {
              <label
                class="flex cursor-pointer items-center gap-2 rounded-full border border-line px-4 py-1.5 text-caption has-checked:border-transparent has-checked:bg-positive has-checked:text-on-ink"
              >
                <input
                  type="radio"
                  class="sr-only"
                  [name]="'tf-' + formId"
                  [checked]="answer() === value"
                  (change)="answer.set(value)"
                />
                {{ (value ? 'exams.true' : 'exams.false') | transloco }}
              </label>
            }
          </div>
          @if (error('answer')) {
            <span class="text-caption text-accent-text">{{
              'exams.q.errors.PICK' | transloco
            }}</span>
          }
        </fieldset>
      }

      <div class="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'exams.q.points' | transloco }}</span>
          <input
            type="number"
            class="lx-input num"
            min="1"
            [attr.max]="limits.points"
            dir="ltr"
            [value]="points()"
            (input)="points.set(+$any($event.target).value)"
            [attr.aria-invalid]="!!error('points') || null"
          />
          @if (error('points')) {
            <span class="text-caption text-accent-text">{{
              'exams.q.errors.POINTS' | transloco: { max: limits.points }
            }}</span>
          }
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium"
            >{{ (kind() === 'ESSAY' ? 'exams.q.modelAnswer' : 'exams.q.explanation') | transloco }}
            <span class="font-normal text-muted">({{ 'common.optional' | transloco }})</span></span
          >
          <textarea
            class="lx-input"
            rows="2"
            [attr.maxlength]="limits.explanation"
            [value]="explanation()"
            (input)="explanation.set($any($event.target).value)"
          ></textarea>
          <span class="text-caption text-muted">{{
            (kind() === 'ESSAY' ? 'exams.q.modelAnswerHint' : 'exams.q.explanationHint') | transloco
          }}</span>
        </label>
      </div>

      <!-- Where it sits in the bank (M9.1). -->
      <ng-content />

      @if (serverError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="ink" size="sm" [loading]="busy()">
          {{ saveLabel() ?? (question() ? 'exams.q.save' : 'exams.q.add') | transloco }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class QuestionForm implements OnInit, OnDestroy {
  /** The question to edit; null for a new one. */
  readonly question = input<Omit<ExamQuestion, 'bankQuestionId'> | null>(null);
  readonly busy = input(false);
  /** Field errors from the server, by field. */
  readonly serverErrors = input<Record<string, string>>({});
  readonly serverError = input<string | null>(null);
  /** In place of the button's usual words. */
  readonly saveLabel = input<string>();
  readonly saved = output<QuestionSave>();
  readonly cancelled = output<void>();

  protected readonly kinds = QUESTION_KINDS;
  protected readonly limits = EXAM_LIMITS;
  protected readonly formId = Math.random().toString(36).slice(2);

  protected readonly kind = signal<QuestionKind>('SINGLE');
  protected readonly body = signal('');
  protected readonly choices = signal<Choice[]>(blankChoices());
  protected readonly answer = signal<boolean | null>(null);
  protected readonly points = signal(1);
  protected readonly explanation = signal('');
  private readonly image = signal<ImageChange>(null);
  private readonly localUrl = signal<string | null>(null);
  protected readonly imageError = signal<string | null>(null);
  private readonly checked = signal(false);

  protected readonly preview = computed(() => {
    if (this.image() === 'remove') return null;
    return this.localUrl() ?? this.question()?.imageUrl ?? null;
  });

  private readonly fields = computed<QuestionFields>(() => {
    const kind = this.kind();
    const choice = kind === 'SINGLE' || kind === 'MULTIPLE';
    return {
      kind,
      body: this.body(),
      points: this.points(),
      explanation: this.explanation(),
      options: choice ? this.choices().map((c) => ({ body: c.body, isCorrect: c.isCorrect })) : [],
      answer: kind === 'TRUE_FALSE' ? this.answer() : null,
    };
  });

  /** The shared rules' first error for each field, once the teacher tried to save. */
  private readonly clientErrors = computed<Record<string, string>>(() => {
    if (!this.checked()) return {};
    const result = questionSchema.safeParse(this.fields());
    const errors: Record<string, string> = {};
    for (const issue of result.success ? [] : result.error.issues) {
      const field = String(issue.path[0] ?? '');
      // An empty choice is reported on the choices as a whole.
      const key = issue.path.length > 1 && field === 'options' ? 'options' : field;
      errors[key] ??= issue.path.length > 1 ? 'EMPTY_OPTION' : issue.message;
    }
    return errors;
  });

  ngOnInit(): void {
    const q = this.question();
    if (!q) return;
    this.kind.set(q.kind);
    this.body.set(q.body);
    this.points.set(q.points);
    this.explanation.set(q.explanation ?? '');
    this.answer.set(q.answer);
    if (q.options.length) {
      this.choices.set(q.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect })));
    }
  }

  ngOnDestroy(): void {
    this.revoke();
  }

  protected error(field: string): string | null {
    return this.clientErrors()[field] ?? this.serverErrors()[field] ?? null;
  }

  protected pickKind(kind: QuestionKind): void {
    // From several right answers to one: keep the first.
    if (kind === 'SINGLE') {
      let seen = false;
      this.choices.update((list) =>
        list.map((c) => {
          const keep = c.isCorrect && !seen;
          if (c.isCorrect) seen = true;
          return { ...c, isCorrect: keep };
        }),
      );
    }
    this.kind.set(kind);
  }

  protected markRight(index: number, on: boolean): void {
    this.choices.update((list) =>
      list.map((c, i) =>
        this.kind() === 'SINGLE'
          ? { ...c, isCorrect: i === index }
          : i === index
            ? { ...c, isCorrect: on }
            : c,
      ),
    );
  }

  protected setChoice(index: number, body: string): void {
    this.choices.update((list) => list.map((c, i) => (i === index ? { ...c, body } : c)));
  }

  protected addChoice(): void {
    this.choices.update((list) => [...list, { body: '', isCorrect: false }]);
  }

  protected removeChoice(index: number): void {
    this.choices.update((list) => list.filter((_, i) => i !== index));
  }

  protected pickImage(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    if (file.size > QUESTION_IMAGE_SOURCE_MAX_BYTES) {
      this.imageError.set('exams.q.imageTooLarge');
      return;
    }
    this.imageError.set(null);
    this.revoke();
    this.localUrl.set(URL.createObjectURL(file));
    this.image.set(file);
  }

  protected clearImage(): void {
    this.revoke();
    this.image.set(this.question()?.imageUrl ? 'remove' : null);
  }

  protected submit(): void {
    this.checked.set(true);
    if (Object.keys(this.clientErrors()).length) return;
    this.saved.emit({ fields: this.fields(), image: this.image() });
  }

  private revoke(): void {
    const url = this.localUrl();
    if (url) URL.revokeObjectURL(url);
    this.localUrl.set(null);
  }
}

function blankChoices(): Choice[] {
  return [
    { body: '', isCorrect: true },
    { body: '', isCorrect: false },
    { body: '', isCorrect: false },
    { body: '', isCorrect: false },
  ];
}
