import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import type { TaxonomyItem, TaxonomyTree } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../api/api-error';
import { LanguageService } from '../i18n/language.service';

export interface GradeOption {
  id: string;
  name: string;
  /** Stage (and system, when there is more than one) the grade belongs to, for grouping. */
  group: string;
  subjectIds: string[];
}

/**
 * The academic taxonomy (systems → stages → grades, and subjects), loaded once and named in the
 * active language. The API caches it, so loading it on demand is cheap.
 */
@Injectable({ providedIn: 'root' })
export class Taxonomy {
  private readonly http = inject(HttpClient);
  private readonly language = inject(LanguageService);
  private readonly tree = signal<TaxonomyTree | null>(null);
  private loading: Promise<void> | null = null;

  readonly ready = computed(() => this.tree() !== null);

  /** Starts loading if needed; resolves when the taxonomy is available. */
  load(): Promise<void> {
    this.loading ??= firstValueFrom(this.http.get<{ data: TaxonomyTree }>(`${API}/taxonomy`)).then(
      (res) => this.tree.set(res.data),
      (error: unknown) => {
        this.loading = null;
        throw error;
      },
    );
    return this.loading;
  }

  readonly grades = computed<GradeOption[]>(() => {
    const tree = this.tree();
    if (!tree) return [];
    const systems = tree.systems.filter((s) => s.isActive);
    return systems.flatMap((system) =>
      system.stages
        .filter((stage) => stage.isActive)
        .flatMap((stage) =>
          stage.grades
            .filter((grade) => grade.isActive)
            .map((grade) => ({
              id: grade.id,
              name: this.name(grade),
              group:
                systems.length > 1
                  ? `${this.name(system)} · ${this.name(stage)}`
                  : this.name(stage),
              subjectIds: grade.subjectIds,
            })),
        ),
    );
  });

  /** Subjects a grade studies; every active subject when its list is not filled in yet. */
  subjectsFor(gradeId: string | null): { id: string; name: string }[] {
    const tree = this.tree();
    if (!tree) return [];
    const grade = this.grades().find((g) => g.id === gradeId);
    const allowed = grade && grade.subjectIds.length ? new Set(grade.subjectIds) : null;
    return tree.subjects
      .filter((s) => s.isActive && (!allowed || allowed.has(s.id)))
      .map((s) => ({ id: s.id, name: this.name(s) }));
  }

  /** Last day of the current academic year (YYYY-MM-DD), the usual end of a course's access. */
  readonly currentYearEnd = computed(
    () => this.tree()?.academicYears.find((y) => y.isCurrent)?.endsOn ?? null,
  );

  gradeName(id: string): string {
    return this.grades().find((g) => g.id === id)?.name ?? '';
  }

  subjectName(id: string): string {
    const subject = this.tree()?.subjects.find((s) => s.id === id);
    return subject ? this.name(subject) : '';
  }

  private name(item: Pick<TaxonomyItem, 'nameAr' | 'nameEn'>): string {
    return this.language.lang() === 'ar' ? item.nameAr : item.nameEn;
  }
}
