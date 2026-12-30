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
import type { ExamDetail } from '@edu/shared';
import { EXAM_LIMITS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { QuestionBody } from '../exams/question-body';
import { ANY_QUESTION, BankApi } from './bank.api';
import { BankFilters } from './bank-filters';
import { BankList } from './bank-list';
import { BankPages } from './bank-pages';
import { BankTags } from './bank-tags';

/**
 * Picks questions of the bank for an exam (M9.1), as many as wanted across pages and filters. It
 * opens on the course's grade and subject; the parent adds them.
 */
@Component({
  selector: 'app-bank-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    Alert,
    Button,
    EmptyState,
    ErrorState,
    SkeletonRows,
    QuestionBody,
    BankFilters,
    BankPages,
    BankTags,
  ],
  template: `
    <section
      class="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card"
      [attr.aria-label]="'bank.pick.title' | transloco"
    >
      <div class="flex flex-col gap-0.5">
        <h2 class="m-0 text-body font-semibold">{{ 'bank.pick.title' | transloco }}</h2>
        <p class="m-0 text-caption text-muted">{{ 'bank.pick.hint' | transloco }}</p>
      </div>
      <app-bank-filters
        [filter]="list.filter()"
        [topics]="list.page()?.topics ?? []"
        (changed)="list.change($event)"
      />
      @if (list.error(); as e) {
        <app-error-state [messageKey]="e" (retry)="list.load()" />
      } @else if (list.page(); as p) {
        <ul class="m-0 flex list-none flex-col gap-2 p-0" [attr.aria-busy]="list.loading()">
          @for (q of p.items; track q.id) {
            <li>
              <label
                class="flex items-start gap-3 rounded-row border border-line p-3 has-checked:border-ink"
                [class]="there().has(q.id) ? 'opacity-60' : 'cursor-pointer'"
              >
                <input
                  type="checkbox"
                  class="mt-1 size-4 flex-none accent-ink"
                  [checked]="there().has(q.id) || picked().includes(q.id)"
                  [disabled]="there().has(q.id)"
                  (change)="toggle(q.id)"
                />
                <span class="flex min-w-0 flex-1 flex-col gap-2">
                  <app-bank-tags [question]="q" />
                  <app-question-body [question]="q" [brief]="true" />
                  @if (there().has(q.id)) {
                    <span class="text-tag font-medium">{{ 'bank.pick.there' | transloco }}</span>
                  }
                </span>
              </label>
            </li>
          } @empty {
            <li>
              <app-empty-state
                icon="search"
                [title]="(list.filtered() ? 'bank.none.title' : 'bank.empty.title') | transloco"
                [body]="(list.filtered() ? 'bank.none.body' : 'bank.empty.body') | transloco"
              />
            </li>
          }
        </ul>
        <app-bank-pages [list]="list" />
      } @else {
        <app-skeleton-rows [rows]="4" />
      }
      @if (tooMany()) {
        <app-alert>{{ 'errors.EXAM_LIMIT_REACHED' | transloco }}</app-alert>
      } @else if (serverError(); as key) {
        <app-alert>{{ key | transloco }}</app-alert>
      }
      <div class="flex flex-wrap items-center gap-2">
        <button
          appButton
          type="button"
          variant="ink"
          size="sm"
          [loading]="busy()"
          [disabled]="!picked().length || tooMany()"
          (click)="add.emit(picked())"
        >
          {{
            picked().length
              ? (picked().length | lxCount: 'bank.pick.add')
              : ('bank.pick.none' | transloco)
          }}
        </button>
        <button appButton type="button" variant="ghost" size="sm" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </section>
  `,
})
export class BankPicker implements OnInit {
  private readonly api = inject(BankApi);

  readonly exam = input.required<ExamDetail>();
  readonly busy = input(false);
  readonly serverError = input<string | null>(null);
  /** The questions picked, in the order they were picked. */
  readonly add = output<string[]>();
  readonly cancelled = output<void>();

  protected readonly list = new BankList(this.api, ANY_QUESTION);
  protected readonly picked = signal<string[]>([]);
  /** Bank questions the exam already has a copy of. */
  protected readonly there = computed(
    () => new Set(this.exam().questions.map((q) => q.bankQuestionId)),
  );
  protected readonly tooMany = computed(
    () => this.exam().questions.length + this.picked().length > EXAM_LIMITS.questions,
  );

  ngOnInit(): void {
    const { gradeLevelId, subjectId } = this.exam();
    this.list.change({ ...ANY_QUESTION, gradeLevelId, subjectId });
  }

  protected toggle(id: string): void {
    this.picked.update((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  }
}
