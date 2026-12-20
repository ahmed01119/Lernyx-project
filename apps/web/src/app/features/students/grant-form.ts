import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidatorFn,
} from '@angular/forms';
import {
  type AccessTargetOption,
  type AccessTerms,
  ACCESS_NOTE_MAX,
  cairoToday,
  parseIdentifier,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { FormState, required } from '../auth/form-helpers';
import { LxAccessPipe } from '../commerce/price-text';
import { StudentsApi } from './students.api';

type Ending = 'UNTIL' | 'FOREVER';

const identifier: ValidatorFn = (c) =>
  !c.value || parseIdentifier(String(c.value)) ? null : { code: 'INVALID_IDENTIFIER' };

const until: ValidatorFn = (c: AbstractControl) => {
  if (c.parent?.get('ending')?.value !== 'UNTIL') return null;
  const value = String(c.value ?? '');
  if (!value) return { code: 'REQUIRED' };
  return value < cairoToday() ? { code: 'PAST' } : null;
};

/** The day `days` from today on Egypt's calendar. */
const daysFromToday = (days: number): string =>
  cairoToday(new Date(Date.now() + days * 86_400_000));

/**
 * Gives a student a course or book by hand (M2.1b): their phone or email, what to give, and until
 * when. The end starts from the item's price terms, else the end of the school year.
 */
@Component({
  selector: 'app-grant-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, Segmented, LxAccessPipe],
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
      <div class="grid gap-4 sm:grid-cols-2">
        <app-field
          for="grant-identifier"
          [label]="'students.grant.identifier' | transloco"
          [hint]="'students.grant.identifierHint' | transloco"
          [error]="state.field('identifier')"
        >
          <input
            class="lx-input"
            id="grant-identifier"
            dir="ltr"
            autocomplete="off"
            formControlName="identifier"
            [attr.aria-invalid]="!!state.field('identifier')"
          />
        </app-field>
        <app-field
          for="grant-target"
          [label]="'students.grant.target' | transloco"
          [error]="state.field('target')"
        >
          <select
            class="lx-input"
            id="grant-target"
            formControlName="target"
            [attr.aria-invalid]="!!state.field('target')"
          >
            <option value="" disabled>{{ 'students.grant.choose' | transloco }}</option>
            @if (courses().length) {
              <optgroup [label]="'nav.courses' | transloco">
                @for (t of courses(); track t.id) {
                  <option [value]="'COURSE:' + t.id">{{ t.title }}</option>
                }
              </optgroup>
            }
            @if (books().length) {
              <optgroup [label]="'nav.books' | transloco">
                @for (t of books(); track t.id) {
                  <option [value]="'BOOK:' + t.id">{{ t.title }}</option>
                }
              </optgroup>
            }
          </select>
        </app-field>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-caption font-medium">{{ 'students.grant.ending' | transloco }}</span>
        <app-segmented
          class="max-w-[320px]"
          [options]="endings()"
          [value]="ending()"
          [label]="'students.grant.ending' | transloco"
          (valueChange)="form.controls.ending.setValue($event)"
        />
        @if (chosen()?.access; as terms) {
          <span class="text-caption text-muted">{{
            'students.grant.fromPrice' | transloco: { terms: (terms | lxAccess) }
          }}</span>
        }
      </div>
      @if (ending() === 'UNTIL') {
        <app-field
          for="grant-until"
          [label]="'students.grant.until' | transloco"
          [error]="state.field('until') ?? state.field('endsOn')"
        >
          <input
            class="lx-input num max-w-56"
            id="grant-until"
            type="date"
            [min]="today"
            formControlName="until"
            [attr.aria-invalid]="!!(state.field('until') ?? state.field('endsOn'))"
          />
        </app-field>
      }

      <app-field
        for="grant-note"
        [label]="'students.grant.note' | transloco"
        [optional]="true"
        [hint]="'students.grant.noteHint' | transloco"
        [error]="state.field('note')"
      >
        <input
          class="lx-input"
          id="grant-note"
          formControlName="note"
          [maxlength]="noteMax"
          [attr.aria-invalid]="!!state.field('note')"
        />
      </app-field>

      <div class="flex flex-wrap gap-2">
        <button appButton type="submit" variant="accent" [loading]="state.busy()">
          {{ 'students.grant.submit' | transloco }}
        </button>
        <button appButton type="button" variant="ghost" (click)="cancelled.emit()">
          {{ 'common.cancel' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class GrantForm {
  private readonly api = inject(StudentsApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly taxonomy = inject(Taxonomy);

  readonly targets = input.required<AccessTargetOption[]>();
  readonly granted = output();
  readonly cancelled = output();

  protected readonly today = cairoToday();
  protected readonly noteMax = ACCESS_NOTE_MAX;
  protected readonly form = this.fb.group({
    identifier: ['', [required, identifier]],
    target: ['', required],
    ending: this.fb.control<Ending>('UNTIL'),
    until: ['', until],
    note: [''],
  });
  protected readonly state = new FormState(this.form);
  protected readonly ending = toSignal(this.form.controls.ending.valueChanges, {
    initialValue: this.form.controls.ending.value,
  });
  private readonly targetValue = toSignal(this.form.controls.target.valueChanges, {
    initialValue: '',
  });

  protected readonly courses = computed(() => this.targets().filter((t) => t.kind === 'COURSE'));
  protected readonly books = computed(() => this.targets().filter((t) => t.kind === 'BOOK'));
  protected readonly chosen = computed(() => {
    const [kind, id] = this.targetValue().split(':');
    return this.targets().find((t) => t.kind === kind && t.id === id) ?? null;
  });
  protected readonly endings = computed<SegmentOption<Ending>[]>(() => {
    this.language.lang();
    return [
      { value: 'UNTIL', label: this.transloco.translate('students.grant.untilDay') },
      { value: 'FOREVER', label: this.transloco.translate('students.grant.forever') },
    ];
  });
  constructor() {
    void this.taxonomy.load().then(
      () => {
        if (!this.form.controls.until.value) this.form.controls.until.setValue(this.yearEnd());
      },
      () => undefined,
    );
    this.form.controls.ending.valueChanges.subscribe(() =>
      this.form.controls.until.updateValueAndValidity({ emitEvent: false }),
    );
    // A chosen item brings its own end, from the terms of its price.
    this.form.controls.target.valueChanges.subscribe(() => {
      const terms = this.chosen()?.access;
      if (terms) this.applyTerms(terms);
    });
  }

  protected async submit(): Promise<void> {
    const v = this.form.getRawValue();
    const [kind, id] = v.target.split(':') as ['COURSE' | 'BOOK', string];
    const ok = await this.state.submit(() =>
      this.api.grant({
        identifier: v.identifier.trim(),
        target: { kind, id },
        endsOn: v.ending === 'UNTIL' ? v.until : null,
        note: v.note.trim() || undefined,
      }),
    );
    if (ok) this.granted.emit();
  }

  private applyTerms(terms: AccessTerms): void {
    if (terms.kind === 'FOREVER') {
      this.form.controls.ending.setValue('FOREVER');
      return;
    }
    this.form.controls.ending.setValue('UNTIL');
    this.form.controls.until.setValue(
      terms.kind === 'UNTIL_DATE' ? terms.until : daysFromToday(terms.days),
    );
  }

  /** The end of the current school year when it is still ahead. */
  private yearEnd(): string {
    const end = this.taxonomy.currentYearEnd();
    return end && end >= cairoToday() ? end : '';
  }
}
