import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnDestroy,
  type OnInit,
  output,
} from '@angular/core';
import { QUESTION_DIFFICULTIES, QUESTION_KINDS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import type { BankFilter } from './bank.api';

/** Narrows the bank's list (M9.1): words of the question, grade, subject, topic, kind, difficulty. */
@Component({
  selector: 'app-bank-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'block' },
  template: `
    <div class="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6" role="search">
      <input
        type="search"
        class="lx-input col-span-2 h-10 md:col-span-3 xl:col-span-1"
        maxlength="200"
        [placeholder]="'bank.search' | transloco"
        [attr.aria-label]="'bank.search' | transloco"
        [value]="filter().q"
        (input)="search($any($event.target).value)"
      />
      <select
        class="lx-input h-10"
        [attr.aria-label]="'courses.form.grade' | transloco"
        (change)="set({ gradeLevelId: $any($event.target).value, topic: '' })"
      >
        <option value="">{{ 'bank.any.grade' | transloco }}</option>
        @for (g of taxonomy.grades(); track g.id) {
          <option [value]="g.id" [selected]="g.id === filter().gradeLevelId">{{ g.name }}</option>
        }
      </select>
      <select
        class="lx-input h-10"
        [attr.aria-label]="'courses.form.subject' | transloco"
        (change)="set({ subjectId: $any($event.target).value, topic: '' })"
      >
        <option value="">{{ 'bank.any.subject' | transloco }}</option>
        @for (s of subjects(); track s.id) {
          <option [value]="s.id" [selected]="s.id === filter().subjectId">{{ s.name }}</option>
        }
      </select>
      <select
        class="lx-input h-10"
        [attr.aria-label]="'bank.topic' | transloco"
        (change)="set({ topic: $any($event.target).value })"
      >
        <option value="">{{ 'bank.any.topic' | transloco }}</option>
        @for (t of topics(); track t) {
          <option [value]="t" [selected]="t === filter().topic">{{ t }}</option>
        }
      </select>
      <select
        class="lx-input h-10"
        [attr.aria-label]="'exams.q.kind' | transloco"
        (change)="set({ kind: $any($event.target).value })"
      >
        <option value="">{{ 'bank.any.kind' | transloco }}</option>
        @for (k of kinds; track k) {
          <option [value]="k" [selected]="k === filter().kind">
            {{ 'exams.kinds.' + k | transloco }}
          </option>
        }
      </select>
      <select
        class="lx-input h-10"
        [attr.aria-label]="'bank.difficulty' | transloco"
        (change)="set({ difficulty: $any($event.target).value })"
      >
        <option value="">{{ 'bank.any.difficulty' | transloco }}</option>
        @for (d of difficulties; track d) {
          <option [value]="d" [selected]="d === filter().difficulty">
            {{ 'bank.levels.' + d | transloco }}
          </option>
        }
      </select>
    </div>
  `,
})
export class BankFilters implements OnInit, OnDestroy {
  protected readonly taxonomy = inject(Taxonomy);

  readonly filter = input.required<BankFilter>();
  /** Topics in use for the grade and subject chosen. */
  readonly topics = input<string[]>([]);
  readonly changed = output<BankFilter>();

  protected readonly kinds = QUESTION_KINDS;
  protected readonly difficulties = QUESTION_DIFFICULTIES;
  protected readonly subjects = computed(() =>
    this.taxonomy.subjectsFor(this.filter().gradeLevelId || null),
  );
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Words typed but not searched for yet. */
  private typed: string | null = null;

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected search(q: string): void {
    clearTimeout(this.timer);
    this.typed = q;
    this.timer = setTimeout(() => this.set({}), 300);
  }

  protected set(patch: Partial<BankFilter>): void {
    clearTimeout(this.timer);
    const next = { ...this.filter(), ...patch };
    if (this.typed !== null) next.q = this.typed;
    this.typed = null;
    // A subject the chosen grade does not study would find nothing.
    if (
      patch.gradeLevelId &&
      next.subjectId &&
      !this.taxonomy.subjectsFor(patch.gradeLevelId).some((s) => s.id === next.subjectId)
    ) {
      next.subjectId = '';
    }
    this.changed.emit(next);
  }
}
