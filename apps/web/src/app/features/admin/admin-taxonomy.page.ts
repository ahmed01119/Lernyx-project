import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AcademicYear, TaxonomyGrade, TaxonomyItem, TaxonomyTree } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi } from './admin.api';
import { TaxonomyItemForm } from './taxonomy-item-form';

type Tab = 'grades' | 'subjects' | 'years';
const TABS: Tab[] = ['grades', 'subjects', 'years'];
const YEAR_LABEL = /^\d{4}\/\d{4}$/;

/**
 * The academic taxonomy for the Super Admin (A5, D11, R7): systems → stages → grades, the
 * subjects taught in each grade, the subject list, and school years. Items are hidden, never
 * deleted, so existing courses and students keep pointing at them.
 */
@Component({
  selector: 'app-admin-taxonomy',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    Alert,
    Autofocus,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
    TaxonomyItemForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.taxonomy.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.taxonomy.subtitle' | transloco }}</p>
      </div>

      <nav
        class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1"
        [attr.aria-label]="'admin.taxonomy.title' | transloco"
      >
        @for (t of tabs; track t) {
          <a
            [routerLink]="[]"
            [queryParams]="{ tab: t === 'grades' ? null : t }"
            [attr.aria-current]="t === current() ? 'page' : null"
            class="flex h-9 flex-none items-center rounded-full px-3.5 text-caption whitespace-nowrap no-underline transition-colors duration-150"
            [class]="
              t === current()
                ? 'bg-ink font-semibold text-on-ink'
                : 'text-muted hover:bg-row hover:text-fg'
            "
            (click)="close()"
            >{{ 'admin.taxonomy.tab.' + t | transloco }}</a
          >
        }
      </nav>

      @if (notice(); as key) {
        <app-alert tone="success">{{ key | transloco }}</app-alert>
      }

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state (retry)="load()" />
        </section>
      } @else if (tree(); as t) {
        @switch (current()) {
          @case ('grades') {
            @if (open() === 'add:systems') {
              <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'admin.taxonomy.add.systems' | transloco }}
                </h2>
                <app-taxonomy-item-form
                  kind="systems"
                  title="admin.taxonomy.add.systems"
                  (saved)="saved('admin.taxonomy.done.added')"
                  (canceled)="close()"
                />
              </section>
            } @else {
              <button
                appButton
                type="button"
                variant="accent"
                class="self-start"
                (click)="toggle('add:systems')"
              >
                <app-icon name="plus" [size]="17" />{{ 'admin.taxonomy.add.systems' | transloco }}
              </button>
            }

            @for (system of t.systems; track system.id) {
              <section
                class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [attr.data-code]="system.code"
              >
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    class="flex min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-start text-fg"
                    [attr.aria-expanded]="expanded().has(system.id)"
                    (click)="expand(system.id)"
                  >
                    <app-icon
                      [name]="expanded().has(system.id) ? 'chevron-up' : 'chevron-down'"
                      [size]="18"
                      class="text-muted"
                    />
                    <span class="flex flex-col gap-0.5">
                      <span class="flex flex-wrap items-center gap-2">
                        <span
                          class="text-heading font-semibold"
                          [class.text-muted]="!system.isActive"
                          ><bdi>{{ name(system) }}</bdi></span
                        >
                        @if (!system.isActive) {
                          <span class="rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">{{
                            'admin.taxonomy.hidden' | transloco
                          }}</span>
                        }
                      </span>
                      <span class="num text-caption text-muted">
                        <bdi dir="ltr">{{ system.code }}</bdi> ·
                        {{ system.stages.length | lxCount: 'admin.taxonomy.stageCount' }} ·
                        {{ gradeCount(system.stages) | lxCount: 'admin.taxonomy.gradeCount' }}
                      </span>
                    </span>
                  </button>
                  <div class="flex flex-wrap gap-1">
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="toggle('edit:' + system.id)"
                    >
                      <app-icon name="pencil" [size]="15" />{{ 'admin.taxonomy.edit' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      (click)="toggle('add:' + system.id)"
                    >
                      <app-icon name="plus" [size]="15" />{{
                        'admin.taxonomy.add.stages' | transloco
                      }}
                    </button>
                  </div>
                </div>

                @if (open() === 'edit:' + system.id) {
                  <app-taxonomy-item-form
                    class="border-t border-line pt-4"
                    kind="systems"
                    title="admin.taxonomy.editTitle"
                    [item]="system"
                    (saved)="saved('admin.taxonomy.done.saved')"
                    (canceled)="close()"
                  />
                }
                @if (open() === 'add:' + system.id) {
                  <div class="flex flex-col gap-3 border-t border-line pt-4">
                    <p class="m-0 text-body font-medium">
                      {{ 'admin.taxonomy.add.stagesIn' | transloco: { name: name(system) } }}
                    </p>
                    <app-taxonomy-item-form
                      kind="stages"
                      title="admin.taxonomy.add.stages"
                      [parentId]="system.id"
                      (saved)="saved('admin.taxonomy.done.added')"
                      (canceled)="close()"
                    />
                  </div>
                }

                @if (expanded().has(system.id)) {
                  @for (stage of system.stages; track stage.id) {
                    <div
                      class="flex flex-col gap-3 border-t border-line pt-4"
                      [attr.data-code]="stage.code"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-3">
                        <div class="flex flex-col gap-0.5">
                          <span class="flex flex-wrap items-center gap-2">
                            <span
                              class="text-body font-semibold"
                              [class.text-muted]="!stage.isActive"
                              ><bdi>{{ name(stage) }}</bdi></span
                            >
                            @if (!stage.isActive) {
                              <span class="rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">{{
                                'admin.taxonomy.hidden' | transloco
                              }}</span>
                            }
                          </span>
                          <span class="num text-caption text-muted">
                            <bdi dir="ltr">{{ stage.code }}</bdi> ·
                            {{ stage.grades.length | lxCount: 'admin.taxonomy.gradeCount' }}
                          </span>
                        </div>
                        <div class="flex flex-wrap gap-1">
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="toggle('edit:' + stage.id)"
                          >
                            <app-icon name="pencil" [size]="15" />{{
                              'admin.taxonomy.edit' | transloco
                            }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="toggle('add:' + stage.id)"
                          >
                            <app-icon name="plus" [size]="15" />{{
                              'admin.taxonomy.add.grades' | transloco
                            }}
                          </button>
                        </div>
                      </div>

                      @if (open() === 'edit:' + stage.id) {
                        <app-taxonomy-item-form
                          kind="stages"
                          title="admin.taxonomy.editTitle"
                          [item]="stage"
                          (saved)="saved('admin.taxonomy.done.saved')"
                          (canceled)="close()"
                        />
                      }
                      @if (open() === 'add:' + stage.id) {
                        <p class="m-0 text-body font-medium">
                          {{ 'admin.taxonomy.add.gradesIn' | transloco: { name: name(stage) } }}
                        </p>
                        <app-taxonomy-item-form
                          kind="grades"
                          title="admin.taxonomy.add.grades"
                          [parentId]="stage.id"
                          (saved)="saved('admin.taxonomy.done.added')"
                          (canceled)="close()"
                        />
                      }

                      <ul class="m-0 flex list-none flex-col gap-2 p-0">
                        @for (grade of stage.grades; track grade.id) {
                          <li class="flex flex-col gap-3" [attr.data-code]="grade.code">
                            <div
                              class="flex flex-wrap items-center justify-between gap-2 rounded-row bg-row px-3.5 py-2.5"
                            >
                              <span class="flex flex-wrap items-center gap-2">
                                <span class="text-body" [class.text-muted]="!grade.isActive"
                                  ><bdi>{{ name(grade) }}</bdi></span
                                >
                                <span class="num text-tag text-muted" dir="ltr">{{
                                  grade.code
                                }}</span>
                                @if (!grade.isActive) {
                                  <span
                                    class="rounded-full bg-card px-2.5 py-0.5 text-tag text-muted"
                                    >{{ 'admin.taxonomy.hidden' | transloco }}</span
                                  >
                                }
                              </span>
                              <span class="flex flex-wrap items-center gap-1">
                                <button
                                  appButton
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  [attr.aria-expanded]="open() === 'subjects:' + grade.id"
                                  (click)="openSubjects(grade)"
                                >
                                  {{
                                    grade.subjectIds.length
                                      ? ('admin.taxonomy.gradeSubjects'
                                        | transloco: { count: grade.subjectIds.length })
                                      : ('admin.taxonomy.allSubjects' | transloco)
                                  }}
                                </button>
                                <button
                                  appButton
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  [attr.aria-label]="
                                    ('admin.taxonomy.edit' | transloco) + ' ' + name(grade)
                                  "
                                  (click)="toggle('edit:' + grade.id)"
                                >
                                  <app-icon name="pencil" [size]="15" />
                                </button>
                              </span>
                            </div>

                            @if (open() === 'edit:' + grade.id) {
                              <app-taxonomy-item-form
                                class="px-1 pb-2"
                                kind="grades"
                                title="admin.taxonomy.editTitle"
                                [item]="grade"
                                (saved)="saved('admin.taxonomy.done.saved')"
                                (canceled)="close()"
                              />
                            }
                            @if (open() === 'subjects:' + grade.id) {
                              <fieldset class="m-0 flex flex-col gap-3 border-0 px-1 pt-0 pb-2">
                                <legend class="mb-2 p-0 text-caption text-muted">
                                  {{
                                    'admin.taxonomy.subjectsHint' | transloco: { name: name(grade) }
                                  }}
                                </legend>
                                <div
                                  class="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-4"
                                >
                                  @for (subject of pickable(grade); track subject.id) {
                                    <label
                                      class="flex cursor-pointer items-center gap-2 text-caption"
                                    >
                                      <input
                                        type="checkbox"
                                        class="lx-checkbox"
                                        [checked]="picked().has(subject.id)"
                                        (change)="pick(subject.id)"
                                      />
                                      <bdi [class.text-muted]="!subject.isActive">{{
                                        name(subject)
                                      }}</bdi>
                                    </label>
                                  }
                                </div>
                                @if (error(); as key) {
                                  <app-alert>{{ key | transloco }}</app-alert>
                                }
                                <div class="flex flex-wrap items-center gap-2">
                                  <button
                                    appButton
                                    type="button"
                                    variant="accent"
                                    size="sm"
                                    [loading]="busy()"
                                    (click)="saveSubjects(grade)"
                                  >
                                    {{ 'common.save' | transloco }}
                                  </button>
                                  <button
                                    appButton
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    (click)="close()"
                                  >
                                    {{ 'common.cancel' | transloco }}
                                  </button>
                                  <span class="num text-caption text-muted">{{
                                    'admin.taxonomy.selected' | transloco: { count: picked().size }
                                  }}</span>
                                </div>
                              </fieldset>
                            }
                          </li>
                        } @empty {
                          <li class="text-caption text-muted">
                            {{ 'admin.taxonomy.noGrades' | transloco }}
                          </li>
                        }
                      </ul>
                    </div>
                  } @empty {
                    <p class="m-0 border-t border-line pt-4 text-caption text-muted">
                      {{ 'admin.taxonomy.noStages' | transloco }}
                    </p>
                  }
                }
              </section>
            }
          }

          @case ('subjects') {
            <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <h2 class="m-0 text-heading font-semibold">
                  {{ t.subjects.length | lxCount: 'admin.taxonomy.subjectCount' }}
                </h2>
                @if (open() !== 'add:subjects') {
                  <button appButton type="button" variant="accent" (click)="toggle('add:subjects')">
                    <app-icon name="plus" [size]="17" />{{
                      'admin.taxonomy.add.subjects' | transloco
                    }}
                  </button>
                }
              </div>
              @if (open() === 'add:subjects') {
                <app-taxonomy-item-form
                  class="border-t border-line pt-4"
                  kind="subjects"
                  title="admin.taxonomy.add.subjects"
                  (saved)="saved('admin.taxonomy.done.added')"
                  (canceled)="close()"
                />
              }
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (subject of t.subjects; track subject.id) {
                  <li class="flex flex-col gap-3" [attr.data-code]="subject.code">
                    <div
                      class="flex flex-wrap items-center justify-between gap-2 rounded-row bg-row px-3.5 py-2.5"
                    >
                      <span class="flex flex-wrap items-center gap-2">
                        <span class="text-body" [class.text-muted]="!subject.isActive"
                          ><bdi>{{ name(subject) }}</bdi></span
                        >
                        <span class="num text-tag text-muted" dir="ltr">{{ subject.code }}</span>
                        @if (!subject.isActive) {
                          <span class="rounded-full bg-card px-2.5 py-0.5 text-tag text-muted">{{
                            'admin.taxonomy.hidden' | transloco
                          }}</span>
                        }
                      </span>
                      <span class="flex items-center gap-2">
                        <span class="num text-caption text-muted">{{
                          usage().get(subject.id) ?? 0 | lxCount: 'admin.taxonomy.inGrades'
                        }}</span>
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          [attr.aria-label]="
                            ('admin.taxonomy.edit' | transloco) + ' ' + name(subject)
                          "
                          (click)="toggle('edit:' + subject.id)"
                        >
                          <app-icon name="pencil" [size]="15" />
                        </button>
                      </span>
                    </div>
                    @if (open() === 'edit:' + subject.id) {
                      <app-taxonomy-item-form
                        class="px-1 pb-2"
                        kind="subjects"
                        title="admin.taxonomy.editTitle"
                        [item]="subject"
                        (saved)="saved('admin.taxonomy.done.saved')"
                        (canceled)="close()"
                      />
                    }
                  </li>
                }
              </ul>
            </section>
          }

          @case ('years') {
            <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-col gap-0.5">
                  <h2 class="m-0 text-heading font-semibold">
                    {{ 'admin.taxonomy.tab.years' | transloco }}
                  </h2>
                  <p class="m-0 text-caption text-muted">
                    {{ 'admin.taxonomy.years.hint' | transloco }}
                  </p>
                </div>
                @if (open() !== 'add:year') {
                  <button appButton type="button" variant="accent" (click)="openYear()">
                    <app-icon name="plus" [size]="17" />{{ 'admin.taxonomy.years.add' | transloco }}
                  </button>
                }
              </div>

              @if (open() === 'add:year') {
                <form
                  class="flex flex-col gap-4 border-t border-line pt-4"
                  (submit)="$event.preventDefault(); saveYear()"
                  novalidate
                  [attr.aria-label]="'admin.taxonomy.years.add' | transloco"
                >
                  <div class="grid gap-4 sm:grid-cols-3">
                    <app-field
                      for="year-label"
                      [label]="'admin.taxonomy.years.label' | transloco"
                      [hint]="'admin.taxonomy.years.labelHint' | transloco"
                      [error]="yearErr('label')"
                    >
                      <input
                        #labelBox
                        appAutofocus
                        id="year-label"
                        class="lx-input num"
                        dir="ltr"
                        maxlength="9"
                        [value]="year().label"
                        (input)="setYear('label', labelBox.value)"
                        [attr.aria-invalid]="!!yearErr('label') || null"
                      />
                    </app-field>
                    <app-field
                      for="year-start"
                      [label]="'admin.taxonomy.years.startsOn' | transloco"
                      [error]="yearErr('startsOn')"
                    >
                      <input
                        #startBox
                        id="year-start"
                        class="lx-input num"
                        type="date"
                        dir="ltr"
                        [value]="year().startsOn"
                        (input)="setYear('startsOn', startBox.value)"
                      />
                    </app-field>
                    <app-field
                      for="year-end"
                      [label]="'admin.taxonomy.years.endsOn' | transloco"
                      [error]="yearErr('endsOn')"
                    >
                      <input
                        #endBox
                        id="year-end"
                        class="lx-input num"
                        type="date"
                        dir="ltr"
                        [value]="year().endsOn"
                        (input)="setYear('endsOn', endBox.value)"
                      />
                    </app-field>
                  </div>
                  <div class="flex items-start gap-2.5 text-caption">
                    <input
                      #currentBox
                      id="year-current"
                      type="checkbox"
                      class="lx-checkbox mt-px"
                      [checked]="year().isCurrent"
                      (change)="year.set({ ...year(), isCurrent: currentBox.checked })"
                    />
                    <label for="year-current" class="cursor-pointer font-medium">{{
                      'admin.taxonomy.years.makeCurrentNow' | transloco
                    }}</label>
                  </div>
                  @if (error(); as key) {
                    <app-alert>{{ key | transloco }}</app-alert>
                  }
                  <div class="flex flex-wrap gap-2">
                    <button appButton type="submit" variant="accent" size="sm" [loading]="busy()">
                      {{ 'admin.taxonomy.form.add' | transloco }}
                    </button>
                    <button appButton type="button" variant="ghost" size="sm" (click)="close()">
                      {{ 'common.cancel' | transloco }}
                    </button>
                  </div>
                </form>
              }

              @if (error() && open()?.startsWith('current:')) {
                <app-alert>{{ error()! | transloco }}</app-alert>
              }
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (y of years(); track y.id) {
                  <li
                    class="flex flex-wrap items-center justify-between gap-2 rounded-row bg-row px-3.5 py-3"
                    [attr.data-year]="y.label"
                  >
                    <span class="flex flex-col gap-0.5">
                      <span class="flex items-center gap-2">
                        <span class="num text-body font-semibold" dir="ltr">{{ y.label }}</span>
                        @if (y.isCurrent) {
                          <span
                            class="rounded-full bg-positive-soft px-2.5 py-0.5 text-tag font-medium"
                            >{{ 'admin.taxonomy.years.current' | transloco }}</span
                          >
                        }
                      </span>
                      <span class="num text-caption text-muted">{{
                        'admin.billing.range'
                          | transloco: { from: (y.startsOn | lxDate), to: (y.endsOn | lxDate) }
                      }}</span>
                    </span>
                    @if (!y.isCurrent) {
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        [loading]="busy() && open() === 'current:' + y.id"
                        (click)="makeCurrent(y)"
                      >
                        {{ 'admin.taxonomy.years.makeCurrent' | transloco }}
                      </button>
                    }
                  </li>
                }
              </ul>
            </section>
          }
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      }
    </div>
  `,
})
export class AdminTaxonomyPage implements OnInit {
  private readonly api = inject(AdminApi);
  private readonly language = inject(LanguageService);

  /** From the address: `?tab=subjects|years`; systems and grades when absent. */
  readonly tab = input<string | undefined>(undefined);

  protected readonly tabs = TABS;
  protected readonly tree = signal<TaxonomyTree | null>(null);
  protected readonly failed = signal(false);
  /** The one form open on the page: `add:<kind or parent id>`, `edit:<id>`, `subjects:<id>`. */
  protected readonly open = signal<string | null>(null);
  protected readonly expanded = signal(new Set<string>());
  protected readonly picked = signal(new Set<string>());
  protected readonly year = signal({ label: '', startsOn: '', endsOn: '', isCurrent: false });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly yearErrors = signal<Record<string, string>>({});
  protected readonly notice = signal<string | null>(null);

  protected readonly current = computed<Tab>(() =>
    TABS.includes(this.tab() as Tab) ? (this.tab() as Tab) : 'grades',
  );
  /** Newest first. */
  protected readonly years = computed(() =>
    (this.tree()?.academicYears ?? []).slice().sort((a, b) => b.startsOn.localeCompare(a.startsOn)),
  );
  /** How many grades teach each subject. */
  protected readonly usage = computed(() => {
    const counts = new Map<string, number>();
    for (const system of this.tree()?.systems ?? []) {
      for (const stage of system.stages) {
        for (const grade of stage.grades) {
          for (const id of grade.subjectIds) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    }
    return counts;
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.tree.set(await this.api.taxonomy());
    } catch {
      this.failed.set(true);
    }
  }

  protected name(item: TaxonomyItem): string {
    return this.language.lang() === 'ar' ? item.nameAr : item.nameEn;
  }

  protected gradeCount(stages: { grades: unknown[] }[]): number {
    return stages.reduce((n, s) => n + s.grades.length, 0);
  }

  protected expand(id: string): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected toggle(key: string): void {
    this.notice.set(null);
    this.error.set(null);
    this.open.set(this.open() === key ? null : key);
  }

  protected close(): void {
    this.open.set(null);
    this.error.set(null);
  }

  protected async saved(noticeKey: string): Promise<void> {
    await this.load();
    this.open.set(null);
    this.notice.set(noticeKey);
  }

  // ---- Subjects of a grade ----

  /** Active subjects, plus hidden ones the grade still has (so they can be removed). */
  protected pickable(grade: TaxonomyGrade): TaxonomyItem[] {
    return (this.tree()?.subjects ?? []).filter(
      (s) => s.isActive || grade.subjectIds.includes(s.id),
    );
  }

  protected openSubjects(grade: TaxonomyGrade): void {
    this.picked.set(new Set(grade.subjectIds));
    this.toggle(`subjects:${grade.id}`);
  }

  protected pick(id: string): void {
    this.picked.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected async saveSubjects(grade: TaxonomyGrade): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.setGradeSubjects(grade.id, [...this.picked()]);
      await this.saved('admin.taxonomy.done.subjects');
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  // ---- School years ----

  /** Starts from the year after the newest one: September to June. */
  protected openYear(): void {
    const newest = this.years()[0];
    const start = newest ? Number(newest.label.slice(0, 4)) + 1 : new Date().getFullYear();
    this.year.set({
      label: `${start}/${start + 1}`,
      startsOn: `${start}-09-01`,
      endsOn: `${start + 1}-06-30`,
      isCurrent: false,
    });
    this.yearErrors.set({});
    this.toggle('add:year');
  }

  protected setYear(field: 'label' | 'startsOn' | 'endsOn', value: string): void {
    this.year.update((y) => ({ ...y, [field]: value }));
  }

  protected yearErr(field: string): string | null {
    return this.yearErrors()[field] ?? null;
  }

  protected async saveYear(): Promise<void> {
    if (this.busy()) return;
    const y = { ...this.year(), label: this.year().label.trim() };
    const errors: Record<string, string> = {};
    if (!YEAR_LABEL.test(y.label)) errors['label'] = y.label ? 'INVALID' : 'REQUIRED';
    if (!y.startsOn) errors['startsOn'] = 'REQUIRED';
    if (!y.endsOn) errors['endsOn'] = 'REQUIRED';
    else if (y.startsOn && y.endsOn <= y.startsOn) errors['endsOn'] = 'INVALID';
    this.yearErrors.set(errors);
    this.error.set(null);
    if (Object.keys(errors).length) return;
    this.busy.set(true);
    try {
      await this.api.createAcademicYear(y);
      await this.saved('admin.taxonomy.done.yearAdded');
    } catch (e) {
      const error = toApiError(e);
      const fields: Record<string, string> = {};
      // The label is unique, so a duplicate comes back as a taken code.
      for (const f of error.fieldErrors) {
        fields[f.field === 'code' ? 'label' : f.field] = f.code === 'TAKEN' ? 'YEAR_TAKEN' : f.code;
      }
      this.yearErrors.set(fields);
      this.error.set(error.fieldErrors.length ? null : error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  protected async makeCurrent(y: AcademicYear): Promise<void> {
    if (this.busy()) return;
    this.open.set(`current:${y.id}`);
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.setCurrentAcademicYear(y.id);
      await this.saved('admin.taxonomy.done.yearCurrent');
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
