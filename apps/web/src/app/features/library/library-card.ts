import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type LibraryItem, mayRate } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Stars } from '../../shared/ui/stars';
import { BookCover } from '../books/book-cover';

/** A course or book the student holds, or held (M2.4a): how far, until when, and the way in. */
@Component({
  selector: 'app-library-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, Button, Icon, Stars, BookCover],
  host: { class: 'flex h-full' },
  template: `
    @let i = item();
    <article class="flex w-full gap-4 rounded-card bg-card p-5 shadow-card">
      @if (i.kind === 'BOOK') {
        <app-book-cover
          class="w-20 flex-none self-start"
          [class.opacity-60]="i.state === 'ENDED'"
          [url]="i.coverUrl"
          [title]="i.title"
        />
      }
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div class="flex flex-col gap-1">
          <span class="flex items-center justify-between gap-2 text-caption text-muted">
            <bdi class="truncate">{{ i.teacher.name }}</bdi>
            <span class="flex-none rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
              'library.kind.' + i.kind | transloco
            }}</span>
          </span>
          <h3 class="m-0 text-heading font-semibold">
            @if (i.onPage) {
              <a [routerLink]="page()" class="text-fg no-underline hover:underline"
                ><bdi>{{ i.title }}</bdi></a
              >
            } @else {
              <bdi>{{ i.title }}</bdi>
            }
          </h3>
          @if (i.edition; as e) {
            <span class="num text-caption text-muted">
              {{ 'books.editions.number' | transloco: { number: e.number } }}
              @if (e.label) {
                · <bdi>{{ e.label }}</bdi>
              }
            </span>
          }
          <span class="num flex items-center gap-1.5 text-caption text-muted">
            <app-icon [name]="i.state === 'ENDED' ? 'lock' : 'calendar'" [size]="14" />
            @if (!i.endsOn) {
              {{ 'library.forever' | transloco }}
            } @else {
              {{
                (i.state === 'ENDED' ? 'library.ended' : 'library.until')
                  | transloco: { date: (i.endsOn | lxDate: day) }
              }}
            }
          </span>
        </div>

        @if (i.progress; as p) {
          @if (p.total && i.state !== 'SOON') {
            <div class="flex items-center gap-3">
              <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-row" aria-hidden="true">
                <span
                  class="block h-full rounded-full bg-positive"
                  [style.width.%]="(p.done / p.total) * 100"
                ></span>
              </span>
              <span class="num text-tag text-muted">{{
                'home.lessonsDone' | transloco: { done: p.done, total: p.total }
              }}</span>
            </div>
          }
        }

        @if (i.reading; as r) {
          <div class="flex items-center gap-3">
            <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-row" aria-hidden="true">
              <span
                class="block h-full rounded-full bg-positive"
                [style.width.%]="(r.page / r.pages) * 100"
              ></span>
            </span>
            <span class="num text-tag text-muted">{{ 'library.atPage' | transloco: r }}</span>
          </div>
        }

        <!-- They read an older edition (M9.2); its page says how to get the newer one. -->
        @if (!native && i.edition?.newer && i.onPage && i.state === 'OPEN') {
          <a
            [routerLink]="page()"
            class="flex items-center gap-1.5 self-start rounded-full bg-row px-3 py-1.5 text-caption font-medium text-fg no-underline hover:bg-track"
          >
            <app-icon name="book" [size]="14" />{{ 'library.newEdition' | transloco }}
          </a>
        }

        <!-- Rating the course (M2.4c), on its page. -->
        @if (i.stars) {
          <a
            [routerLink]="i.onPage ? page() : null"
            fragment="rate"
            class="flex items-center gap-2 self-start text-caption text-muted no-underline"
          >
            {{ 'reviews.yours' | transloco }} <app-stars [value]="i.stars" [size]="14" />
          </a>
        } @else if (canRate()) {
          <a
            [routerLink]="page()"
            fragment="rate"
            class="flex items-center gap-1.5 self-start rounded-full bg-row px-3 py-1.5 text-caption font-medium text-fg no-underline hover:bg-track"
          >
            <app-icon name="star" [size]="14" class="text-star" />{{ 'reviews.rate' | transloco }}
          </a>
        }

        @switch (i.state) {
          @case ('SOON') {
            <p class="num m-0 text-caption">
              {{ 'library.soon' | transloco: { date: (i.opensAt | lxDate: moment) } }}
            </p>
          }
          @case ('UNAVAILABLE') {
            <p class="m-0 text-caption">{{ 'library.unavailable' | transloco }}</p>
          }
          @case ('ENDED') {
            @if (!i.onPage) {
              <p class="m-0 text-caption">{{ 'library.endedAway' | transloco }}</p>
            }
          }
          @default {
            @if (i.next; as next) {
              @if (!finished()) {
                <p class="m-0 text-caption">
                  <span class="text-muted">{{ 'library.next' | transloco }}</span>
                  &ngsp;<bdi>{{ next.title }}</bdi>
                </p>
              }
            } @else if (i.kind === 'COURSE') {
              <p class="m-0 text-caption text-muted">
                {{ 'library.noLessons' | transloco }}
              </p>
            }
          }
        }

        @if (i.state === 'OPEN' && i.next; as next) {
          <a appButton variant="ink" size="sm" class="mt-auto self-start" [routerLink]="lesson()">
            <app-icon name="play" [size]="14" />{{ action() | transloco }}
          </a>
        } @else if (i.state === 'OPEN' && i.kind === 'BOOK') {
          <a
            appButton
            variant="ink"
            size="sm"
            class="num mt-auto self-start"
            [routerLink]="['/t', i.teacher.slug, 'b', i.id, 'read']"
          >
            <app-icon name="book" [size]="14" />
            @if (i.reading; as r) {
              {{ 'library.readOn' | transloco: { page: r.page } }}
            } @else {
              {{ 'library.read' | transloco }}
            }
          </a>
        } @else if (!native && i.onPage && i.state === 'ENDED') {
          <a appButton variant="outline" size="sm" class="mt-auto self-start" [routerLink]="page()">
            {{ 'library.renew' | transloco }}
          </a>
        }
      </div>
    </article>
  `,
})
export class LibraryCard {
  readonly item = input.required<LibraryItem>();
  /** Nothing about buying or renewing in the phone app (D124). */
  protected readonly native = inject(NATIVE_APP);

  /** A day on Egypt's calendar: shown as that day wherever the reader is. */
  protected readonly day: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeZone: 'UTC' };
  protected readonly moment: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  };

  protected readonly page = computed(() => {
    const i = this.item();
    return ['/t', i.teacher.slug, i.kind === 'COURSE' ? 'c' : 'b', i.id];
  });
  protected readonly lesson = computed(() => {
    const i = this.item();
    return ['/t', i.teacher.slug, 'c', i.id, 'l', i.next?.id ?? ''];
  });
  protected readonly finished = computed(() => {
    const p = this.item().progress;
    return !!p?.total && p.done === p.total;
  });
  protected readonly canRate = computed(() => {
    const { progress, onPage, stars } = this.item();
    return !!progress && onPage && !stars && mayRate(progress.done, progress.total);
  });
  protected readonly action = computed(() => {
    const i = this.item();
    if (this.finished()) return 'library.again';
    return i.progress?.done || i.next?.percent ? 'home.resume' : 'home.start';
  });
}
