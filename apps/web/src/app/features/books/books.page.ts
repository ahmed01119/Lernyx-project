import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BookSummary } from '@edu/shared';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BookCover } from './book-cover';
import { BookStatusChip } from './book-status-chip';
import { BooksApi } from './books.api';

/** The workspace's books (M1.6a), newest first, as covers. */
@Component({
  selector: 'app-books-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    BookCover,
    BookStatusChip,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="m-0 text-title font-semibold">{{ 'books.title' | transloco }}</h1>
        @if (canManage && books().length) {
          <a appButton variant="accent" routerLink="new">
            <app-icon name="plus" [size]="18" />{{ 'books.new' | transloco }}
          </a>
        }
      </div>

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (error(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="reload()" />
        </section>
      } @else if (!books().length) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="book"
            [title]="'books.emptyTitle' | transloco"
            [body]="'books.emptyBody' | transloco"
          >
            @if (canManage) {
              <a appButton variant="accent" routerLink="new" class="mt-2">
                <app-icon name="plus" [size]="18" />{{ 'books.first' | transloco }}
              </a>
            }
          </app-empty-state>
        </section>
      } @else {
        <ul
          class="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          @for (book of books(); track book.id; let i = $index) {
            <li class="lx-rise" [style.--i]="i < 9 ? i : 9">
              <a
                [routerLink]="book.id"
                class="group flex h-full flex-col gap-2.5 rounded-card bg-card p-3 text-fg no-underline shadow-card transition-transform duration-200 ease-lx hover:-translate-y-0.5"
              >
                <app-book-cover [url]="book.coverUrl" [title]="book.title" />
                <div class="flex flex-col gap-1 px-0.5">
                  <app-book-status-chip [status]="book.status" class="self-start" />
                  <h2 class="m-0 line-clamp-2 text-body font-semibold group-hover:underline">
                    <bdi>{{ book.title }}</bdi>
                  </h2>
                  <p class="m-0 text-tag text-muted">
                    {{ taxonomy.gradeName(book.gradeLevelId) }} ·
                    {{ taxonomy.subjectName(book.subjectId) }}
                  </p>
                  <p class="num m-0 text-tag text-muted">
                    @if (book.pageCount) {
                      {{ book.pageCount | lxCount: 'books.pageCount' }}
                    } @else {
                      {{ 'books.noFile' | transloco }}
                    }
                  </p>
                </div>
              </a>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class BooksPage implements OnInit {
  private readonly api = inject(BooksApi);
  protected readonly taxonomy = inject(Taxonomy);
  protected readonly canManage = inject(WorkspaceContext).can('content.book.manage');

  protected readonly books = signal<BookSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.reload();
  }

  protected async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [books] = await Promise.all([this.api.list(), this.taxonomy.load()]);
      this.books.set(books);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }
}
