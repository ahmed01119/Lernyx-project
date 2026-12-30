import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DirectoryEntry, LocalizedName, TeacherDirectory } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { PlatformContext } from '../../core/platform/platform-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LearnApi } from '../learn/learn.api';
import { nameIn } from '../public/public-text';
import { TeacherCard } from '../public/teacher-card';

/** Typing pauses this long before the list is asked again. */
const SEARCH_DELAY_MS = 300;

/**
 * "Teachers on the platform" on the student home (D102): every listed teacher and center, the
 * student's own first, filtered by subject, grade (the student's own to begin with) and name.
 * On a center's own platform it lists the center's teachers; on a teacher's platform it is not shown.
 */
@Component({
  selector: 'app-teacher-directory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    LxCountPipe,
    Button,
    Icon,
    TeacherCard,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    @if (shown()) {
      <section class="flex flex-col gap-4" data-teacher-directory>
        <div class="flex flex-wrap items-baseline justify-between gap-3">
          <h2 class="m-0 text-heading font-semibold">
            {{ (onCenter() ? 'directory.centerTitle' : 'directory.title') | transloco }}
          </h2>
          @if (page(); as d) {
            <span class="num text-caption text-muted" data-directory-total>{{
              d.total | lxCount: (onCenter() ? 'centerPage.teacherCount' : 'directory.count')
            }}</span>
          }
        </div>
        @if (!onCenter()) {
          <a
            routerLink="/explore"
            class="flex items-center gap-1.5 self-start rounded-full bg-row px-3.5 py-2 text-caption font-medium text-fg no-underline hover:bg-track"
          >
            <app-icon name="search" [size]="14" />{{ 'explore.fromHome' | transloco }}
          </a>
        }
        @if (page(); as d) {
          <div class="flex flex-wrap gap-2">
            <label class="relative w-full sm:w-auto sm:max-w-72 sm:flex-1">
              <span class="sr-only">{{ 'directory.search' | transloco }}</span>
              <app-icon
                name="search"
                [size]="16"
                class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                type="search"
                class="lx-input w-full ps-9"
                [placeholder]="'directory.search' | transloco"
                [value]="q()"
                (input)="search($any($event.target).value)"
                data-directory-search
              />
            </label>
            @if (d.subjects.length > 1) {
              <select
                class="lx-input min-w-36 flex-1 sm:w-auto sm:flex-none"
                [attr.aria-label]="'groups.filter.subject' | transloco"
                [value]="subject()"
                (change)="pick('subject', $any($event.target).value)"
                data-directory-filter="subject"
              >
                <option value="">{{ 'groups.filter.allSubjects' | transloco }}</option>
                @for (s of d.subjects; track s.ar) {
                  <option [value]="s.ar">{{ name(s) }}</option>
                }
              </select>
            }
            @if (d.grades.length > 1) {
              <select
                class="lx-input min-w-36 flex-1 sm:w-auto sm:flex-none"
                [attr.aria-label]="'groups.filter.grade' | transloco"
                [value]="d.grade ?? ''"
                (change)="pick('grade', $any($event.target).value)"
                data-directory-filter="grade"
              >
                <option value="">{{ 'groups.filter.allGrades' | transloco }}</option>
                @for (g of d.grades; track g.ar) {
                  <option [value]="g.ar">{{ name(g) }}</option>
                }
              </select>
            }
          </div>
        }
        @if (loading() && !items().length) {
          <div class="rounded-card bg-card p-6 shadow-card"><app-skeleton-rows [rows]="3" /></div>
        } @else if (error(); as e) {
          <div class="rounded-card bg-card shadow-card">
            <app-error-state [messageKey]="e" (retry)="load()" />
          </div>
        } @else if (!items().length) {
          <div class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="search"
              [title]="'directory.noneTitle' | transloco"
              [body]="'directory.noneBody' | transloco"
            />
          </div>
        } @else {
          <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
            @for (t of items(); track t.slug + (t.teacherId ?? '')) {
              <li class="flex">
                <app-teacher-card [teacher]="t" />
              </li>
            }
          </ul>
          @if (page()?.nextCursor) {
            <button
              appButton
              variant="outline"
              class="self-center"
              [disabled]="loading()"
              (click)="more()"
              data-directory-more
            >
              {{ 'directory.more' | transloco }}
            </button>
          }
        }
      </section>
    }
  `,
})
export class TeacherDirectorySection implements OnInit, OnDestroy {
  private readonly learn = inject(LearnApi);
  private readonly language = inject(LanguageService);
  private readonly platform = inject(PlatformContext);

  /** Not on a teacher's own platform: its content is that teacher's only. */
  protected readonly shown = computed(() => this.platform.brand()?.workspaceType !== 'TEACHER');
  protected readonly onCenter = computed(() => this.platform.brand()?.workspaceType === 'CENTER');

  protected readonly page = signal<TeacherDirectory | null>(null);
  protected readonly items = signal<DirectoryEntry[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly q = signal('');
  protected readonly subject = signal('');
  /** Undefined until the student picks one: the API starts with the student's own grade. */
  private grade: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Answers to an older question are dropped. */
  private asked = 0;

  ngOnInit(): void {
    if (this.shown()) void this.load();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected search(value: string): void {
    this.q.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(), SEARCH_DELAY_MS);
  }

  protected pick(filter: 'subject' | 'grade', value: string): void {
    if (filter === 'subject') this.subject.set(value);
    else this.grade = value;
    void this.load();
  }

  protected async load(cursor?: string): Promise<void> {
    const ask = ++this.asked;
    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await this.learn.teachers({
        subject: this.subject() || undefined,
        grade: this.grade,
        q: this.q().trim() || undefined,
        cursor,
      });
      if (ask !== this.asked) return;
      this.page.set(page);
      this.items.update((shown) => (cursor ? [...shown, ...page.items] : page.items));
    } catch (e) {
      if (ask !== this.asked) return;
      this.error.set(toApiError(e).messageKey);
    } finally {
      if (ask === this.asked) this.loading.set(false);
    }
  }

  protected more(): void {
    const cursor = this.page()?.nextCursor;
    if (cursor) void this.load(cursor);
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}
