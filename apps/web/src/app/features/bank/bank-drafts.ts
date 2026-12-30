import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import {
  DRAFT_LANGUAGES,
  type DraftLanguage,
  EXAM_LIMITS,
  QUESTION_DRAFT_LIMITS,
  QUESTION_KINDS,
  type QuestionDraft,
  type QuestionDrafts,
  type QuestionKind,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { QuestionBody } from '../exams/question-body';
import { QuestionForm, type QuestionSave } from '../exams/question-form';
import { BankApi, type BankPlace } from './bank.api';
import { BankPlaceFields } from './bank-place-fields';
import { BankTags } from './bank-tags';

/**
 * Questions drafted with AI (M10.3a, D121), on the bank's page: what to write, and the drafts
 * waiting for the member to read, who takes each into the bank or drops it.
 */
@Component({
  selector: 'app-bank-drafts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Alert,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
    QuestionBody,
    QuestionForm,
    BankPlaceFields,
    BankTags,
  ],
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <div class="flex items-start justify-between gap-3">
        <h2 class="m-0 text-heading font-semibold">{{ 'bank.drafts.title' | transloco }}</h2>
        <button
          type="button"
          class="lx-icon-btn flex-none"
          [attr.aria-label]="'common.close' | transloco"
          [title]="'common.close' | transloco"
          (click)="closed.emit()"
        >
          <app-icon name="close" [size]="16" />
        </button>
      </div>

      @if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load()" />
      } @else if (data(); as d) {
        @if (!d.ai.enabled) {
          <p class="m-0 max-w-[70ch] text-caption">{{ 'bank.drafts.about' | transloco }}</p>
          @if (isOwner()) {
            <p class="m-0 max-w-[70ch] text-tag text-muted">
              {{ 'bank.drafts.privacy' | transloco }}
            </p>
            <button
              appButton
              type="button"
              size="sm"
              class="self-start"
              [loading]="busy() === 'switch'"
              (click)="turn(true)"
            >
              {{ 'bank.drafts.turnOn' | transloco }}
            </button>
          } @else {
            <p class="m-0 text-tag text-muted">{{ 'bank.drafts.ownerOnly' | transloco }}</p>
          }
        } @else {
          <form class="flex flex-col gap-4" novalidate (submit)="$event.preventDefault(); write()">
            <app-bank-place-fields [(place)]="place" [topics]="topics()" [errors]="errors()" />
            <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
              <app-field
                for="draft-kind"
                [label]="'exams.q.kind' | transloco"
                class="col-span-2 md:col-span-1"
              >
                <select
                  id="draft-kind"
                  class="lx-input"
                  (change)="kind.set($any($event.target).value)"
                >
                  @for (k of kinds; track k) {
                    <option [value]="k" [selected]="k === kind()">
                      {{ 'exams.kinds.' + k | transloco }}
                    </option>
                  }
                </select>
              </app-field>
              <app-field
                for="draft-language"
                [label]="'bank.drafts.language' | transloco"
                class="col-span-2 md:col-span-1"
              >
                <select
                  id="draft-language"
                  class="lx-input"
                  (change)="language.set($any($event.target).value)"
                >
                  @for (l of languages; track l) {
                    <option [value]="l" [selected]="l === language()">
                      {{ 'bank.drafts.languages.' + l | transloco }}
                    </option>
                  }
                </select>
              </app-field>
              <app-field for="draft-count" [label]="'bank.drafts.count' | transloco">
                <select
                  id="draft-count"
                  class="lx-input num"
                  (change)="count.set(+$any($event.target).value)"
                >
                  @for (n of counts; track n) {
                    <option [value]="n" [selected]="n === count()">{{ n | lxNumber }}</option>
                  }
                </select>
              </app-field>
              <app-field
                for="draft-points"
                [label]="'bank.drafts.points' | transloco"
                [error]="errors()['points']"
              >
                <input
                  id="draft-points"
                  type="number"
                  dir="ltr"
                  class="lx-input num"
                  min="1"
                  [attr.max]="maxPoints"
                  [value]="points()"
                  (input)="points.set(+$any($event.target).value)"
                />
              </app-field>
            </div>
            <app-field
              for="draft-text"
              [label]="'bank.drafts.text' | transloco"
              [optional]="true"
              [hint]="'bank.drafts.textHint' | transloco"
              [error]="errors()['text']"
            >
              <textarea
                id="draft-text"
                class="lx-input"
                rows="4"
                [attr.maxlength]="limits.text"
                [value]="text()"
                (input)="text.set($any($event.target).value)"
              ></textarea>
            </app-field>
            <div class="flex flex-wrap items-center gap-3">
              <button
                appButton
                type="submit"
                size="sm"
                [disabled]="!d.ai.left"
                [loading]="busy() === 'write'"
              >
                {{ 'bank.drafts.write' | transloco }}
              </button>
              <span class="num text-tag text-muted" aria-live="polite">{{
                busy() === 'write'
                  ? ('bank.drafts.writing' | transloco)
                  : ('bank.drafts.left' | transloco: { n: (d.ai.left | lxNumber) })
              }}</span>
              @if (isOwner()) {
                <button
                  type="button"
                  class="ms-auto border-0 bg-transparent p-0 text-tag text-muted hover:text-fg hover:underline"
                  [disabled]="!!busy()"
                  (click)="turn(false)"
                >
                  {{ 'bank.drafts.turnOff' | transloco }}
                </button>
              }
            </div>
          </form>
        }

        @if (error(); as e) {
          <!-- The form of a draft being edited shows its own. -->
          @if (!editing()) {
            <app-alert>{{ e.key | transloco: { limit: e.limit } }}</app-alert>
          }
        }
        @if (fewer()) {
          <p class="m-0 text-caption text-muted">{{ 'bank.drafts.fewer' | transloco }}</p>
        }
        @if (d.items.length) {
          <div class="flex flex-col gap-1 border-t border-line pt-4">
            <h3 class="num m-0 text-body font-semibold">
              {{ d.items.length | lxCount: 'bank.drafts.waiting' }}
            </h3>
            <p class="m-0 text-caption text-muted">{{ 'bank.drafts.check' | transloco }}</p>
          </div>
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            @for (q of d.items; track q.id) {
              <li>
                @if (editing() === q.id) {
                  <app-question-form
                    [question]="q"
                    [busy]="busy() === q.id"
                    [serverErrors]="errors()"
                    [serverError]="error()?.key ?? null"
                    [saveLabel]="'bank.drafts.accept'"
                    (saved)="acceptEdited(q, $event)"
                    (cancelled)="stop()"
                  >
                    <app-bank-place-fields
                      [(place)]="editedPlace"
                      [topics]="topics()"
                      [errors]="errors()"
                    />
                  </app-question-form>
                } @else {
                  <article class="flex flex-col gap-3 rounded-row border border-line p-4">
                    <app-bank-tags [question]="q" />
                    <app-question-body [question]="q" />
                    @if (itemError()?.id === q.id) {
                      <app-alert>{{ itemError()!.key | transloco }}</app-alert>
                    }
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="button"
                        size="sm"
                        [loading]="busy() === q.id"
                        [disabled]="!!busy()"
                        (click)="accept(q)"
                      >
                        {{ 'bank.drafts.accept' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        [disabled]="!!busy()"
                        (click)="edit(q)"
                      >
                        {{ 'bank.drafts.edit' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        [disabled]="!!busy()"
                        (click)="dismiss(q)"
                      >
                        {{ 'bank.drafts.dismiss' | transloco }}
                      </button>
                    </div>
                  </article>
                }
              </li>
            }
          </ul>
        }
      } @else {
        <app-skeleton-rows [rows]="3" />
      }
    </section>
  `,
})
export class BankDrafts implements OnInit {
  private readonly api = inject(BankApi);

  readonly isOwner = input(false);
  readonly topics = input<string[]>([]);
  /** Where the questions will sit, kept by the page. */
  readonly place = model.required<BankPlace>();
  readonly data = model<QuestionDrafts | null>(null);
  readonly closed = output<void>();
  /** A draft went into the bank. */
  readonly accepted = output<void>();

  protected readonly limits = QUESTION_DRAFT_LIMITS;
  protected readonly maxPoints = EXAM_LIMITS.points;
  protected readonly kinds = QUESTION_KINDS;
  protected readonly languages = DRAFT_LANGUAGES;
  protected readonly counts = Array.from({ length: QUESTION_DRAFT_LIMITS.count }, (_, i) => i + 1);

  protected readonly kind = signal<QuestionKind>('SINGLE');
  protected readonly language = signal<DraftLanguage>('ar');
  protected readonly count = signal(5);
  protected readonly points = signal(1);
  protected readonly text = signal('');

  /** 'write', 'switch', or the draft being taken or dropped. */
  protected readonly busy = signal<string | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly error = signal<{ key: string; limit?: unknown } | null>(null);
  protected readonly itemError = signal<{ id: string; key: string } | null>(null);
  protected readonly editing = signal<string | null>(null);
  protected readonly editedPlace = signal<BankPlace>({
    gradeLevelId: '',
    subjectId: '',
    topic: '',
    difficulty: null,
  });
  private readonly asked = signal<{ count: number; made: number } | null>(null);
  /** Some of what came back could not be used. */
  protected readonly fewer = computed(() => {
    const a = this.asked();
    return !!a && a.made < a.count;
  });

  ngOnInit(): void {
    if (!this.data()) void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.data.set(await this.api.drafts());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async write(): Promise<void> {
    const place = this.place();
    const text = this.text().trim();
    const missing: Record<string, string> = {};
    if (!place.gradeLevelId) missing['gradeLevelId'] = 'REQUIRED';
    if (!place.subjectId) missing['subjectId'] = 'REQUIRED';
    if (!place.topic.trim() && !text) missing['topic'] = 'TOPIC_OR_TEXT';
    this.stop();
    this.errors.set(missing);
    if (this.busy() || Object.keys(missing).length) return;
    const count = this.count();
    this.asked.set(null);
    this.busy.set('write');
    try {
      const { made, ...drafts } = await this.api.writeDrafts({
        ...place,
        kind: this.kind(),
        language: this.language(),
        count,
        points: this.points(),
        text,
      });
      this.data.set(drafts);
      this.asked.set({ count, made });
    } catch (e) {
      this.failed(e);
      // It may have used one of the month's requests.
      void this.load();
    } finally {
      this.busy.set(null);
    }
  }

  protected edit(q: QuestionDraft): void {
    this.stop();
    this.editedPlace.set(placeOf(q));
    this.editing.set(q.id);
  }

  protected stop(): void {
    this.editing.set(null);
    this.errors.set({});
    this.error.set(null);
    this.itemError.set(null);
  }

  protected accept(q: QuestionDraft): Promise<void> {
    const { kind, body, points, answer } = q;
    return this.take(q, () =>
      this.api.acceptDraft(q.id, {
        ...placeOf(q),
        kind,
        body,
        points,
        answer,
        explanation: q.explanation ?? '',
        options: q.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect })),
      }),
    );
  }

  protected async acceptEdited(q: QuestionDraft, save: QuestionSave): Promise<void> {
    const place = this.editedPlace();
    if (!place.subjectId) {
      this.errors.set({ subjectId: 'REQUIRED' });
      return;
    }
    await this.take(q, async () => {
      const saved = await this.api.acceptDraft(q.id, { ...save.fields, ...place });
      if (save.image instanceof File) {
        try {
          await this.api.setImage(saved.id, save.image);
        } catch (e) {
          // The question is in the bank already: only its picture is missing.
          this.error.set({ key: toApiError(e).messageKey });
        }
      }
    });
  }

  protected dismiss(q: QuestionDraft): Promise<void> {
    return this.take(q, () => this.api.dismissDraft(q.id), false);
  }

  protected async turn(enabled: boolean): Promise<void> {
    if (this.busy()) return;
    this.stop();
    this.busy.set('switch');
    try {
      await this.api.turnDrafts(enabled);
      this.data.update((d) => d && { ...d, ai: { ...d.ai, enabled } });
    } catch (e) {
      this.failed(e);
    } finally {
      this.busy.set(null);
    }
  }

  /** Does something with a draft that ends it. */
  private async take(
    q: QuestionDraft,
    action: () => Promise<unknown>,
    toBank = true,
  ): Promise<void> {
    if (this.busy()) return;
    this.errors.set({});
    this.error.set(null);
    this.itemError.set(null);
    this.busy.set(q.id);
    try {
      await action();
      this.drop(q);
      if (toBank) this.accepted.emit();
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'QUESTION_DRAFT_NOT_FOUND') {
        this.drop(q);
        this.error.set({ key: error.messageKey });
      } else if (this.editing() === q.id) {
        this.failed(e);
      } else {
        this.itemError.set({ id: q.id, key: error.messageKey });
      }
    } finally {
      this.busy.set(null);
    }
  }

  private drop(q: QuestionDraft): void {
    if (this.editing() === q.id) this.editing.set(null);
    this.asked.set(null);
    this.data.update((d) => d && { ...d, items: d.items.filter((x) => x.id !== q.id) });
  }

  private failed(e: unknown): void {
    const error = toApiError(e);
    if (error.fieldErrors.length) {
      this.errors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
    } else {
      this.error.set({ key: error.messageKey, limit: LIMITS[error.code] });
    }
  }
}

/** The number named in the message of each refusal. */
const LIMITS: Record<string, number> = {
  QUESTION_DRAFTS_LIMIT: QUESTION_DRAFT_LIMITS.perMonth,
  QUESTION_DRAFTS_WAITING: QUESTION_DRAFT_LIMITS.waiting,
};

const placeOf = (q: QuestionDraft): BankPlace => ({
  gradeLevelId: q.gradeLevelId,
  subjectId: q.subjectId,
  topic: q.topic ?? '',
  difficulty: q.difficulty,
});
