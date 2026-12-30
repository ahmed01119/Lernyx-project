import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  EXPLORE_KINDS,
  EXPLORE_SORTS,
  type ExploreKind,
  type ExplorePage as Found,
  type ExploreSort,
  type LocalizedName,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PageMeta } from './page-meta';
import { PublicBookGrid, PublicCourseGrid } from './public-cards';
import { PublicFrame } from './public-frame';
import { nameIn } from './public-text';
import { PublicApi } from './public.api';
import { TeacherCard } from './teacher-card';

/** Typing pauses this long before the page is asked again. */
const SEARCH_DELAY_MS = 300;

type Param = 'kind' | 'q' | 'subject' | 'grade' | 'free' | 'sort';

/**
 * Finding courses, books and teachers across the platform, /explore (M9.3), for anyone. The words
 * and filters are in the address, so a search can be shared and "back" returns to it. Rendered on
 * the server for search engines.
 */
@Component({
  selector: 'app-explore-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
    PublicCourseGrid,
    PublicBookGrid,
    TeacherCard,
  ],
  host: { ngSkipHydration: 'true', class: 'block' },
  template: `
    <app-public-frame>
      <div class="flex flex-col gap-5 pt-4">
        <header class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'explore.title' | transloco }}</h1>
          <p class="m-0 text-body text-muted">{{ 'explore.subtitle' | transloco }}</p>
        </header>

        <label class="relative">
          <span class="sr-only">{{ 'explore.search' | transloco }}</span>
          <app-icon
            name="search"
            [size]="18"
            class="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            #searchBox
            type="search"
            class="lx-input w-full bg-card ps-11 shadow-card"
            maxlength="60"
            [placeholder]="'explore.search' | transloco"
            [value]="q() ?? ''"
            (input)="search(searchBox.value)"
          />
        </label>

        <nav class="flex flex-wrap gap-2" [attr.aria-label]="'explore.kinds' | transloco">
          @for (k of kinds; track k) {
            <a
              routerLink="/explore"
              [queryParams]="{ kind: k === 'COURSE' ? null : k, sort: null, free: null }"
              queryParamsHandling="merge"
              [attr.aria-current]="k === shown() ? 'page' : null"
              class="flex items-center gap-2 rounded-full px-4 py-2 text-caption font-medium no-underline"
              [class]="k === shown() ? 'bg-ink text-on-ink' : 'bg-card text-fg hover:bg-track'"
            >
              {{ 'explore.kind.' + k | transloco }}
              @if (found(); as f) {
                <span class="num opacity-70">{{ f.total[k] }}</span>
              }
            </a>
          }
        </nav>

        @if (found(); as f) {
          <div class="flex flex-wrap items-center gap-2">
            @if (subjects().length > 1 || subject()) {
              <select
                #subjectBox
                class="lx-input min-w-36 flex-1 bg-card sm:w-auto sm:flex-none"
                [attr.aria-label]="'groups.filter.subject' | transloco"
                (change)="set({ subject: subjectBox.value })"
              >
                <option value="">{{ 'groups.filter.allSubjects' | transloco }}</option>
                @for (s of subjects(); track s.ar) {
                  <option [value]="s.ar" [selected]="s.ar === subject()">{{ name(s) }}</option>
                }
              </select>
            }
            @if (grades().length > 1 || grade()) {
              <select
                #gradeBox
                class="lx-input min-w-36 flex-1 bg-card sm:w-auto sm:flex-none"
                [attr.aria-label]="'groups.filter.grade' | transloco"
                (change)="set({ grade: gradeBox.value })"
              >
                <option value="">{{ 'groups.filter.allGrades' | transloco }}</option>
                @for (g of grades(); track g.ar) {
                  <option [value]="g.ar" [selected]="g.ar === grade()">{{ name(g) }}</option>
                }
              </select>
            }
            <select
              #sortBox
              class="lx-input min-w-36 flex-1 bg-card sm:w-auto sm:flex-none"
              [attr.aria-label]="'explore.sortLabel' | transloco"
              (change)="set({ sort: sortBox.value === 'NEW' ? '' : sortBox.value })"
            >
              @for (s of sorts(); track s) {
                <option [value]="s" [selected]="s === order()">
                  {{
                    (s === 'NEW' && shown() === 'TEACHER' ? 'explore.bySize' : 'explore.sort.' + s)
                      | transloco
                  }}
                </option>
              }
            </select>
            @if (shown() !== 'TEACHER') {
              <label
                class="flex h-11 cursor-pointer items-center gap-2 rounded-row bg-card px-3.5 text-caption"
              >
                <input
                  #freeBox
                  type="checkbox"
                  class="lx-checkbox"
                  [checked]="free() === 'true'"
                  (change)="set({ free: freeBox.checked ? 'true' : '' })"
                />
                {{ 'explore.free.' + shown() | transloco }}
              </label>
            }
          </div>
        }

        @if (error(); as e) {
          <section class="rounded-card bg-card shadow-card">
            <app-error-state [messageKey]="e" (retry)="reload()" />
          </section>
        } @else if (found(); as f) {
          <div [class.opacity-60]="loading()" [attr.aria-busy]="loading()">
            @if (!f.total[f.kind]) {
              <section class="rounded-card bg-card shadow-card">
                @if (narrowed()) {
                  <app-empty-state
                    icon="search"
                    [title]="'explore.noneTitle' | transloco"
                    [body]="'explore.noneBody' | transloco"
                  >
                    <button appButton type="button" variant="outline" size="sm" (click)="clear()">
                      {{ 'explore.clear' | transloco }}
                    </button>
                  </app-empty-state>
                } @else {
                  <app-empty-state
                    icon="search"
                    [title]="'explore.emptyTitle' | transloco"
                    [body]="'explore.emptyBody' | transloco"
                  />
                }
              </section>
            } @else if (f.kind === 'COURSE') {
              <app-public-course-grid [courses]="f.courses" />
            } @else if (f.kind === 'BOOK') {
              <app-public-book-grid [books]="f.books" />
            } @else {
              <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 lg:grid-cols-3">
                @for (t of f.teachers; track t.slug) {
                  <li class="flex"><app-teacher-card [teacher]="t" /></li>
                }
              </ul>
            }
          </div>
          @if (f.nextCursor) {
            <button
              appButton
              type="button"
              variant="outline"
              class="self-center"
              [disabled]="loading()"
              (click)="more()"
            >
              {{ 'directory.more' | transloco }}
            </button>
          }
        } @else {
          <section class="rounded-card bg-card p-6 shadow-card">
            <app-skeleton-rows [rows]="6" />
          </section>
        }
      </div>
    </app-public-frame>
  `,
})
export class ExplorePage {
  private readonly api = inject(PublicApi);
  private readonly meta = inject(PageMeta);
  private readonly tasks = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** From the address. */
  readonly kind = input<string>();
  readonly q = input<string>();
  readonly subject = input<string>();
  readonly grade = input<string>();
  readonly free = input<string>();
  readonly sort = input<string>();

  protected readonly kinds = EXPLORE_KINDS;
  protected readonly shown = computed<ExploreKind>(
    () => EXPLORE_KINDS.find((k) => k === this.kind()) ?? 'COURSE',
  );
  /** Books are not rated (D85), and teachers have no price of their own. */
  protected readonly sorts = computed<ExploreSort[]>(() =>
    EXPLORE_SORTS.filter(
      (s) =>
        s === 'NEW' ||
        (s === 'RATING' ? this.shown() !== 'BOOK' : s === 'PRICE' && this.shown() !== 'TEACHER'),
    ),
  );
  protected readonly order = computed<ExploreSort>(
    () => this.sorts().find((s) => s === this.sort()) ?? 'NEW',
  );
  protected readonly narrowed = computed(
    () => !!(this.q() || this.subject() || this.grade() || this.free() === 'true'),
  );

  /** What was found, with the kind it was asked for: the tabs may be a step ahead of it. */
  protected readonly found = signal<(Found & { kind: ExploreKind }) | null>(null);
  protected readonly subjects = computed(() => withPicked(this.found()?.subjects, this.subject()));
  protected readonly grades = computed(() => withPicked(this.found()?.grades, this.grade()));
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Answers to an older question are dropped. */
  private asked = 0;

  constructor() {
    effect(() => {
      this.query();
      untracked(() => this.load());
    });
    effect(() => {
      this.language.lang();
      const title = this.transloco.translate('explore.title');
      this.meta.set({ title, description: this.transloco.translate('explore.meta') });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  private readonly query = computed(() => ({
    kind: this.shown(),
    q: this.q()?.trim().slice(0, 60),
    subject: this.subject()?.slice(0, 80),
    grade: this.grade()?.slice(0, 80),
    free: this.free() === 'true' && this.shown() !== 'TEACHER' ? 'true' : undefined,
    sort: this.order(),
  }));

  protected search(value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.set({ q: value.trim() }), SEARCH_DELAY_MS);
  }

  /** Changes the address; the page follows it. */
  protected set(change: Partial<Record<Param, string>>): void {
    const queryParams = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v || null]));
    void this.router.navigate(['/explore'], {
      queryParams,
      queryParamsHandling: 'merge',
      // Typing leaves one step to go back over, not one per word.
      replaceUrl: 'q' in change,
    });
  }

  protected clear(): void {
    this.set({ q: '', subject: '', grade: '', free: '' });
  }

  protected reload(): void {
    this.load();
  }

  protected more(): void {
    const cursor = this.found()?.nextCursor;
    if (cursor) this.load(cursor);
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }

  private load(cursor?: string): void {
    const ask = ++this.asked;
    const query = this.query();
    // The server waits for this before sending the page.
    this.tasks.run(async () => {
      this.loading.set(true);
      this.error.set(null);
      try {
        const page = await this.api.explore({ ...query, cursor });
        if (ask !== this.asked) return;
        const before = cursor ? this.found() : null;
        this.found.set({
          ...page,
          kind: query.kind,
          courses: [...(before?.courses ?? []), ...page.courses],
          books: [...(before?.books ?? []), ...page.books],
          teachers: [...(before?.teachers ?? []), ...page.teachers],
        });
      } catch (e) {
        if (ask === this.asked) this.error.set(toApiError(e).messageKey);
      } finally {
        if (ask === this.asked) this.loading.set(false);
      }
    });
  }
}

/** The choices of a filter, with the one picked under another tab even when this one lacks it. */
function withPicked(names: LocalizedName[] = [], picked?: string): LocalizedName[] {
  return !picked || names.some((n) => n.ar === picked)
    ? names
    : [...names, { ar: picked, en: picked }];
}
