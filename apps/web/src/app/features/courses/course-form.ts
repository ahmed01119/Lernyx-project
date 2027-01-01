import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import type { CourseKind } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState, minLength, required } from '../auth/form-helpers';
import type { CourseFields } from './courses.api';

const maxLength =
  (n: number): ValidatorFn =>
  (c) =>
    String(c.value ?? '').trim().length <= n ? null : { code: 'TOO_LONG' };

/**
 * Course details: title, kind, grade, subject and description. Used to create a course and to edit
 * one, and for a book's details (without the kind); `save` runs the API call and the form shows its field errors.
 */
@Component({
  selector: 'app-course-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, Segmented],
  template: `
    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-4"
      [class.lx-shake]="state.shake()"
      novalidate
    >
      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }

      <app-field
        for="course-title"
        [label]="labels() + '.form.title' | transloco"
        [hint]="labels() + '.form.titleHint' | transloco"
        [error]="state.field('title')"
      >
        <input
          class="lx-input"
          id="course-title"
          formControlName="title"
          maxlength="120"
          [attr.aria-invalid]="!!state.field('title')"
        />
      </app-field>

      @if (showKind()) {
        <div class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'courses.form.kind' | transloco }}</span>
          <app-segmented
            class="max-w-[320px]"
            [options]="kinds()"
            [label]="'courses.form.kind' | transloco"
            [value]="kind()"
            (valueChange)="form.controls.kind.setValue($event)"
          />
        </div>
      }

      <div class="grid gap-4 sm:grid-cols-2">
        <app-field
          for="course-grade"
          [label]="'courses.form.grade' | transloco"
          [error]="state.field('gradeLevelId')"
        >
          <select
            class="lx-input"
            id="course-grade"
            formControlName="gradeLevelId"
            [attr.aria-invalid]="!!state.field('gradeLevelId')"
          >
            <option value="" disabled>{{ 'courses.form.choose' | transloco }}</option>
            @for (group of gradeGroups(); track group.name) {
              <optgroup [label]="group.name">
                @for (grade of group.grades; track grade.id) {
                  <option [value]="grade.id">{{ grade.name }}</option>
                }
              </optgroup>
            }
          </select>
        </app-field>

        <app-field
          for="course-subject"
          [label]="'courses.form.subject' | transloco"
          [error]="state.field('subjectId')"
        >
          <select
            class="lx-input"
            id="course-subject"
            formControlName="subjectId"
            [attr.aria-invalid]="!!state.field('subjectId')"
          >
            <option value="" disabled>{{ 'courses.form.choose' | transloco }}</option>
            @for (subject of subjects(); track subject.id) {
              <option [value]="subject.id">{{ subject.name }}</option>
            }
          </select>
        </app-field>
      </div>

      <app-field
        for="course-description"
        [label]="labels() + '.form.description' | transloco"
        [optional]="true"
        [hint]="labels() + '.form.descriptionHint' | transloco"
        [error]="state.field('description')"
      >
        <textarea
          class="lx-input"
          id="course-description"
          formControlName="description"
          rows="4"
          maxlength="2000"
          [attr.aria-invalid]="!!state.field('description')"
        ></textarea>
      </app-field>

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ submitLabel() }}
        </button>
        @if (cancelable()) {
          <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
            {{ 'common.cancel' | transloco }}
          </button>
        }
      </div>
    </form>
  `,
})
export class CourseForm implements OnInit {
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly taxonomy = inject(Taxonomy);

  readonly initial = input<Partial<CourseFields> | null>(null);
  readonly submitLabel = input.required<string>();
  readonly cancelable = input(false);
  /** Books (M1.6) share this form without the course kind. */
  readonly showKind = input(true);
  /** Where the title and description labels come from: `courses.form` or `books.form`. */
  readonly labels = input<'courses' | 'books'>('courses');
  /** The API call; errors it throws are shown on the form. */
  readonly save = input.required<(fields: CourseFields) => Promise<unknown>>();
  readonly cancelled = output();

  protected readonly form = this.fb.group({
    title: ['', [required, minLength(2), maxLength(120)]],
    kind: this.fb.control<CourseKind>('REGULAR'),
    gradeLevelId: ['', required],
    subjectId: ['', required],
    description: ['', maxLength(2000)],
  });
  protected readonly state = new FormState(this.form);

  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  private readonly gradeId = toSignal(this.form.controls.gradeLevelId.valueChanges, {
    initialValue: '',
  });

  protected readonly kinds = computed<SegmentOption<CourseKind>[]>(() => {
    this.language.lang();
    return [
      { value: 'REGULAR', label: this.transloco.translate('courses.kind.REGULAR') },
      { value: 'REVISION', label: this.transloco.translate('courses.kind.REVISION') },
    ];
  });

  protected readonly gradeGroups = computed(() => {
    const groups: { name: string; grades: { id: string; name: string }[] }[] = [];
    for (const grade of this.taxonomy.grades()) {
      let group = groups.find((g) => g.name === grade.group);
      if (!group) groups.push((group = { name: grade.group, grades: [] }));
      group.grades.push({ id: grade.id, name: grade.name });
    }
    return groups;
  });

  protected readonly subjects = computed(() => this.taxonomy.subjectsFor(this.gradeId()));

  constructor() {
    // A subject the newly chosen grade does not study is cleared.
    this.form.controls.gradeLevelId.valueChanges.subscribe((gradeId) => {
      const subject = this.form.controls.subjectId.value;
      if (
        subject &&
        this.taxonomy.ready() &&
        !this.taxonomy.subjectsFor(gradeId).some((s) => s.id === subject)
      ) {
        this.form.controls.subjectId.setValue('');
      }
    });
  }

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
    const initial = this.initial();
    if (initial) this.form.patchValue(initial, { emitEvent: true });
  }

  protected async submit(): Promise<void> {
    const value = this.form.getRawValue();
    await this.state.submit(() =>
      this.save()({
        ...value,
        title: value.title.trim(),
        description: value.description.trim(),
      }),
    );
  }
}
