import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  model,
  type OnInit,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import type { TeacherProfile } from './teachers.api';

/** Picks the subjects and grades a teacher teaches at the center (M5.2), as toggle chips. */
@Component({
  selector: 'app-teacher-profile-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex flex-col gap-4' },
  template: `
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="mb-2 p-0 text-caption font-medium">
        {{ 'teachers.form.subjects' | transloco }}
      </legend>
      <div class="flex flex-wrap gap-1.5" [attr.data-pick]="'subjects-' + idPrefix()">
        @for (s of subjects(); track s.id) {
          <button
            type="button"
            class="rounded-full border-0 px-3 py-1.5 text-caption transition-colors duration-150"
            [class]="
              has('subjectIds', s.id)
                ? 'bg-ink font-medium text-on-ink'
                : 'bg-row text-fg hover:bg-track'
            "
            [attr.aria-pressed]="has('subjectIds', s.id)"
            (click)="toggle('subjectIds', s.id)"
          >
            {{ s.name }}
          </button>
        }
      </div>
    </fieldset>
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="mb-2 p-0 text-caption font-medium">
        {{ 'teachers.form.grades' | transloco }}
      </legend>
      @for (group of gradeGroups(); track group.name) {
        <div class="flex flex-col gap-1.5">
          <span class="text-tag text-muted">{{ group.name }}</span>
          <div class="flex flex-wrap gap-1.5">
            @for (g of group.grades; track g.id) {
              <button
                type="button"
                class="rounded-full border-0 px-3 py-1.5 text-caption transition-colors duration-150"
                [class]="
                  has('gradeLevelIds', g.id)
                    ? 'bg-ink font-medium text-on-ink'
                    : 'bg-row text-fg hover:bg-track'
                "
                [attr.aria-pressed]="has('gradeLevelIds', g.id)"
                (click)="toggle('gradeLevelIds', g.id)"
              >
                {{ g.name }}
              </button>
            }
          </div>
        </div>
      }
    </fieldset>
  `,
})
export class TeacherProfilePicker implements OnInit {
  private readonly taxonomy = inject(Taxonomy);

  readonly value = model.required<TeacherProfile>();
  readonly idPrefix = input('teacher');

  ngOnInit(): void {
    void this.taxonomy.load().catch(() => undefined);
  }

  protected subjects() {
    return this.taxonomy.subjectsFor(null);
  }

  protected gradeGroups(): { name: string; grades: { id: string; name: string }[] }[] {
    const groups = new Map<string, { id: string; name: string }[]>();
    for (const g of this.taxonomy.grades()) {
      groups.set(g.group, [...(groups.get(g.group) ?? []), { id: g.id, name: g.name }]);
    }
    return [...groups].map(([name, grades]) => ({ name, grades }));
  }

  protected has(field: keyof TeacherProfile, id: string): boolean {
    return this.value()[field].includes(id);
  }

  protected toggle(field: keyof TeacherProfile, id: string): void {
    this.value.update((v) => ({
      ...v,
      [field]: v[field].includes(id) ? v[field].filter((x) => x !== id) : [...v[field], id],
    }));
  }
}
