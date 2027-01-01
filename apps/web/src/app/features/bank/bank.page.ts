import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import type { BankQuestion, QuestionDrafts } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { QuestionBody } from '../exams/question-body';
import { QuestionForm, type QuestionSave } from '../exams/question-form';
import { ANY_QUESTION, BankApi, type BankFilter, type BankPlace } from './bank.api';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { BankDrafts } from './bank-drafts';
import { BankFilters } from './bank-filters';
import { BankList } from './bank-list';
import { BankPages } from './bank-pages';
import { BankPlaceFields } from './bank-place-fields';
import { BankTags } from './bank-tags';

const NOWHERE: BankPlace = { gradeLevelId: '', subjectId: '', topic: '', difficulty: null };

/**
 * The question bank (M9.1, D116): questions kept once and copied into any exam from the exam's
 * own page. What is changed or deleted here never touches an exam.
 */
@Component({
  selector: 'app-bank-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    QuestionBody,
    QuestionForm,
    BankDrafts,
    BankFilters,
    BankPages,
    BankPlaceFields,
    BankTags,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'bank.title' | transloco }}</h1>
          <p class="m-0 max-w-[60ch] text-caption text-muted">{{ 'bank.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          @if (drafts()?.ai?.available && !drafting()) {
            <button appButton type="button" variant="ghost" (click)="startDrafting()">
              {{ 'bank.drafts.open' | transloco }}
              @if (drafts()?.items?.length; as n) {
                <span class="num rounded-full bg-row px-2 text-tag">{{ n | lxNumber }}</span>
              }
            </button>
          }
          @if (editing() !== 'new') {
            <button appButton type="button" variant="accent" (click)="startNew()">
              <app-icon name="plus" [size]="18" />{{ 'exams.q.add' | transloco }}
            </button>
          }
        </div>
      </header>

      @if (drafting()) {
        <app-bank-drafts
          [(place)]="draftPlace"
          [(data)]="drafts"
          [isOwner]="isOwner()"
          [topics]="list.page()?.topics ?? []"
          (accepted)="list.go(1)"
          (closed)="drafting.set(false)"
        />
      }

      @if (editing() === 'new') {
        <app-question-form
          [busy]="busy()"
          [serverErrors]="errors()"
          [serverError]="formError()"
          (saved)="save($event, null)"
          (cancelled)="stop()"
        >
          <app-bank-place-fields
            [(place)]="place"
            [topics]="list.page()?.topics ?? []"
            [errors]="errors()"
          />
        </app-question-form>
      }

      <app-bank-filters
        [filter]="list.filter()"
        [topics]="list.page()?.topics ?? []"
        (changed)="changeFilter($event)"
      />

      @if (notice(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }

      @if (list.error(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="list.load()" />
        </section>
      } @else if (list.page(); as p) {
        @if (p.total) {
          <p class="num m-0 text-caption text-muted" aria-live="polite">
            {{ p.total | lxCount: 'exams.questionCount' }}
          </p>
        }
        <ul class="m-0 flex list-none flex-col gap-3 p-0" [attr.aria-busy]="list.loading()">
          @for (q of p.items; track q.id) {
            <li>
              @if (editing() === q.id) {
                <app-question-form
                  [question]="q"
                  [busy]="busy()"
                  [serverErrors]="errors()"
                  [serverError]="formError()"
                  (saved)="save($event, q)"
                  (cancelled)="stop()"
                >
                  <app-bank-place-fields
                    [(place)]="place"
                    [topics]="p.topics"
                    [errors]="errors()"
                  />
                </app-question-form>
              } @else {
                <article class="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card">
                  <div class="flex items-start gap-2">
                    <app-bank-tags [question]="q" />
                    <span class="flex flex-none items-center">
                      <button
                        type="button"
                        class="lx-icon-btn"
                        [attr.aria-label]="'exams.q.edit' | transloco"
                        [title]="'exams.q.edit' | transloco"
                        (click)="startEditing(q)"
                      >
                        <app-icon name="pencil" [size]="16" />
                      </button>
                      <button
                        type="button"
                        class="lx-icon-btn"
                        [attr.aria-label]="'exams.q.delete' | transloco"
                        [title]="'exams.q.delete' | transloco"
                        (click)="confirming.set(q.id)"
                      >
                        <app-icon name="trash" [size]="16" />
                      </button>
                    </span>
                  </div>
                  <app-question-body [question]="q" />
                  @if (q.usedIn) {
                    <span class="num text-tag text-muted">{{
                      q.usedIn | lxCount: 'bank.usedIn'
                    }}</span>
                  }
                  @if (confirming() === q.id) {
                    <div
                      class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2"
                    >
                      <span class="flex-1 text-caption text-accent-text">{{
                        'bank.deleteConfirm' | transloco
                      }}</span>
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="busy()"
                        (click)="remove(q)"
                      >
                        {{ 'courses.delete' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="confirming.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </div>
                  }
                </article>
              }
            </li>
          } @empty {
            <li class="rounded-card bg-card shadow-card">
              <app-empty-state
                [icon]="list.filtered() ? 'search' : 'homework'"
                [title]="(list.filtered() ? 'bank.none.title' : 'bank.empty.title') | transloco"
                [body]="(list.filtered() ? 'bank.none.body' : 'bank.empty.body') | transloco"
              />
            </li>
          }
        </ul>
        <app-bank-pages [list]="list" />
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class QuestionBankPage implements OnInit {
  private readonly api = inject(BankApi);

  private readonly workspace = inject(WorkspaceContext);
  protected readonly isOwner = computed(() => !!this.workspace.access()?.workspace.isOwner);

  /** Questions drafted with AI; null until read, or when the platform has none set up. */
  protected readonly drafts = signal<QuestionDrafts | null>(null);
  protected readonly drafting = signal(false);
  protected readonly draftPlace = signal<BankPlace>(NOWHERE);

  protected readonly list = new BankList(this.api, ANY_QUESTION);
  /** The question being written: its id, 'new', or none. */
  protected readonly editing = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly formError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly place = signal<BankPlace>(NOWHERE);

  ngOnInit(): void {
    void this.list.load();
    // The page works without them, so a failure only leaves the button out.
    void this.api.drafts().then(
      (drafts) => this.drafts.set(drafts),
      () => undefined,
    );
  }

  protected startDrafting(): void {
    this.draftPlace.update((last) => this.placeInView(last));
    this.drafting.set(true);
  }

  protected changeFilter(filter: BankFilter): void {
    // A question being edited would leave the list with what was written in it.
    if (this.editing() !== 'new') this.stop();
    this.list.change(filter);
  }

  protected startNew(): void {
    this.stop();
    // Starts where the teacher is looking, or where the last one was put.
    this.place.update((last) => this.placeInView(last));
    this.editing.set('new');
  }

  private placeInView(last: BankPlace): BankPlace {
    const filter = this.list.filter();
    return {
      gradeLevelId: filter.gradeLevelId || last.gradeLevelId,
      subjectId: filter.subjectId || last.subjectId,
      topic: filter.topic || last.topic,
      difficulty: filter.difficulty || null,
    };
  }

  protected startEditing(q: BankQuestion): void {
    this.stop();
    this.place.set({
      gradeLevelId: q.gradeLevelId,
      subjectId: q.subjectId,
      topic: q.topic ?? '',
      difficulty: q.difficulty,
    });
    this.editing.set(q.id);
  }

  protected stop(): void {
    this.editing.set(null);
    this.confirming.set(null);
    this.errors.set({});
    this.formError.set(null);
    this.notice.set(null);
  }

  protected async save(save: QuestionSave, question: BankQuestion | null): Promise<void> {
    const place = this.place();
    const missing: Record<string, string> = {};
    if (!place.gradeLevelId) missing['gradeLevelId'] = 'REQUIRED';
    if (!place.subjectId) missing['subjectId'] = 'REQUIRED';
    this.errors.set(missing);
    if (Object.keys(missing).length) return;
    await this.run(async () => {
      const fields = { ...save.fields, ...place };
      const saved = question
        ? await this.api.update(question.id, fields)
        : await this.api.add(fields);
      let pictureError: string | null = null;
      try {
        if (save.image instanceof File) await this.api.setImage(saved.id, save.image);
        else if (save.image === 'remove') await this.api.removeImage(saved.id);
      } catch (e) {
        // The question itself is saved: say what happened to its picture and show it.
        pictureError = toApiError(e).messageKey;
      }
      this.stop();
      this.notice.set(pictureError);
      if (question) await this.list.load();
      else this.list.go(1);
    });
  }

  protected async remove(question: BankQuestion): Promise<void> {
    await this.run(async () => {
      await this.api.remove(question.id);
      this.stop();
      await this.list.load();
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    this.notice.set(null);
    try {
      await action();
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'QUESTION_NOT_FOUND') {
        this.stop();
        this.notice.set(error.messageKey);
        void this.list.load();
      } else if (error.fieldErrors.length) {
        this.errors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
      } else if (this.editing()) {
        this.formError.set(error.messageKey);
      } else {
        this.notice.set(error.messageKey);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
