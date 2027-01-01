import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  type OnInit,
} from '@angular/core';
import { BANK_TOPIC_MAX, QUESTION_DIFFICULTIES } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { FormField } from '../../shared/ui/form-field';
import type { BankPlace } from './bank.api';

/** Where a question sits in the bank (M9.1): grade and subject, a topic and how hard it is. */
@Component({
  selector: 'app-bank-place-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, FormField],
  host: { class: 'block' },
  template: `
    <div class="grid gap-4 sm:grid-cols-2">
      @if (withCourse()) {
        <app-field
          [for]="id + '-grade'"
          [label]="'courses.form.grade' | transloco"
          [error]="errors()['gradeLevelId']"
        >
          <select
            class="lx-input"
            [id]="id + '-grade'"
            (change)="pickGrade($any($event.target).value)"
          >
            <option value="" disabled [selected]="!place().gradeLevelId">
              {{ 'courses.form.choose' | transloco }}
            </option>
            @for (g of taxonomy.grades(); track g.id) {
              <option [value]="g.id" [selected]="g.id === place().gradeLevelId">
                {{ g.name }}
              </option>
            }
          </select>
        </app-field>
        <app-field
          [for]="id + '-subject'"
          [label]="'courses.form.subject' | transloco"
          [error]="errors()['subjectId']"
        >
          <select
            class="lx-input"
            [id]="id + '-subject'"
            (change)="set({ subjectId: $any($event.target).value })"
          >
            <option value="" disabled [selected]="!place().subjectId">
              {{ 'courses.form.choose' | transloco }}
            </option>
            @for (s of subjects(); track s.id) {
              <option [value]="s.id" [selected]="s.id === place().subjectId">{{ s.name }}</option>
            }
          </select>
        </app-field>
      }
      <app-field
        [for]="id + '-topic'"
        [label]="'bank.topic' | transloco"
        [optional]="true"
        [hint]="'bank.topicHint' | transloco"
        [error]="errors()['topic']"
      >
        <input
          class="lx-input"
          [id]="id + '-topic'"
          [attr.maxlength]="topicMax"
          [attr.list]="id + '-topics'"
          autocomplete="off"
          [value]="place().topic"
          (input)="set({ topic: $any($event.target).value })"
        />
        <datalist [id]="id + '-topics'">
          @for (t of topics(); track t) {
            <option [value]="t"></option>
          }
        </datalist>
      </app-field>
      <app-field
        [for]="id + '-difficulty'"
        [label]="'bank.difficulty' | transloco"
        [optional]="true"
      >
        <select
          class="lx-input"
          [id]="id + '-difficulty'"
          (change)="set({ difficulty: $any($event.target).value || null })"
        >
          <option value="" [selected]="!place().difficulty">
            {{ 'bank.notSet' | transloco }}
          </option>
          @for (d of difficulties; track d) {
            <option [value]="d" [selected]="d === place().difficulty">
              {{ 'bank.levels.' + d | transloco }}
            </option>
          }
        </select>
      </app-field>
    </div>
  `,
})
export class BankPlaceFields implements OnInit {
  protected readonly taxonomy = inject(Taxonomy);

  readonly place = model.required<BankPlace>();
  /** Off when the grade and subject come from an exam's course. */
  readonly withCourse = input(true);
  readonly topics = input<string[]>([]);
  readonly errors = input<Record<string, string>>({});

  protected readonly id = `place-${Math.random().toString(36).slice(2)}`;
  protected readonly topicMax = BANK_TOPIC_MAX;
  protected readonly difficulties = QUESTION_DIFFICULTIES;
  protected readonly subjects = computed(() =>
    this.taxonomy.subjectsFor(this.place().gradeLevelId || null),
  );

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
  }

  protected set(patch: Partial<BankPlace>): void {
    this.place.update((p) => ({ ...p, ...patch }));
  }

  protected pickGrade(gradeLevelId: string): void {
    const studied = this.taxonomy
      .subjectsFor(gradeLevelId)
      .some((s) => s.id === this.place().subjectId);
    this.set(studied ? { gradeLevelId } : { gradeLevelId, subjectId: '' });
  }
}
