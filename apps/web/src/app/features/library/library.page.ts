import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LibraryItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { NATIVE_APP } from '../../core/native/native-app';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LearnApi } from '../learn/learn.api';
import { LibraryCard } from './library-card';

/** A student's courses and books with every teacher (M2.4a), /learn/library. */
@Component({
  selector: 'app-library-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    LibraryCard,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'library.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'library.subtitle' | transloco }}</p>
      </div>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (items() === null) {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else {
        @for (group of groups(); track group.key) {
          <section class="flex flex-col gap-4">
            <h2 class="m-0 text-heading font-semibold">
              {{ 'library.' + group.key | transloco }}
              <span class="num font-normal text-muted">{{ group.items.length }}</span>
            </h2>
            <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
              @for (item of group.items; track item.id; let i = $index) {
                <li class="lx-rise" [style.--i]="i">
                  <app-library-card [item]="item" />
                </li>
              }
            </ul>
          </section>
        } @empty {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="book"
              [title]="'library.emptyTitle' | transloco"
              [body]="(native ? 'app.libraryEmpty' : 'library.emptyBody') | transloco"
            >
              @if (!native) {
                <a appButton variant="accent" routerLink="/learn/redeem" class="mt-2">
                  <app-icon name="ticket" [size]="18" />{{ 'redeem.have' | transloco }}
                </a>
              }
            </app-empty-state>
          </section>
        }
      }
    </div>
  `,
})
export class LibraryPage {
  private readonly api = inject(LearnApi);
  protected readonly native = inject(NATIVE_APP);
  /** Null while loading. */
  protected readonly items = signal<LibraryItem[] | null>(null);
  protected readonly loadError = signal<string | null>(null);

  /** Courses, books, then what ended; only those with something in them. */
  protected readonly groups = computed(() => {
    const all = this.items() ?? [];
    const live = all.filter((i) => i.state !== 'ENDED');
    return [
      { key: 'courses', items: live.filter((i) => i.kind === 'COURSE') },
      { key: 'books', items: live.filter((i) => i.kind === 'BOOK') },
      { key: 'endedTitle', items: all.filter((i) => i.state === 'ENDED') },
    ].filter((g) => g.items.length);
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.items.set(null);
    try {
      this.items.set(await this.api.library());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }
}
