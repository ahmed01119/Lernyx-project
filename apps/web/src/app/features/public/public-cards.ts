import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  ExploreTeacher,
  LocalizedName,
  PublicBookCard,
  PublicBundleCard,
  PublicCourseCard,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Stars } from '../../shared/ui/stars';
import { Icon } from '../../shared/ui/icon';
import { BookCover } from '../books/book-cover';
import { LxMoneyPipe } from '../commerce/price-text';
import { nameIn } from './public-text';

/** Live courses as cards on a teacher's or a center's page; each opens /t/:slug/c/:id. */
@Component({
  selector: 'app-public-course-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxCountPipe, Stars, LxMoneyPipe],
  template: `
    <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
      @for (c of courses(); track c.id) {
        <li>
          <a
            [routerLink]="['/t', c.teacher?.slug ?? slug(), 'c', c.id]"
            class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
          >
            <span class="flex flex-wrap gap-1.5">
              @if (c.kind === 'REVISION') {
                <span class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink">{{
                  'courses.kind.REVISION' | transloco
                }}</span>
              }
              @if (c.freeLessonCount) {
                <span
                  class="num rounded-full bg-positive-soft px-2.5 py-0.5 text-tag font-medium text-positive"
                  >{{ c.freeLessonCount | lxCount: 'courses.freeLessonCount' }}</span
                >
              }
            </span>
            <strong class="text-body font-semibold break-words"
              ><bdi>{{ c.title }}</bdi></strong
            >
            @if (c.teacher; as t) {
              <span class="flex items-center gap-2 text-caption">
                <span
                  class="flex size-6 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-tag font-semibold text-muted"
                  aria-hidden="true"
                >
                  @if (t.photoUrl) {
                    <img [src]="t.photoUrl" alt="" class="size-full object-cover" loading="lazy" />
                  } @else {
                    {{ t.name.trim().charAt(0) }}
                  }
                </span>
                <bdi class="min-w-0 truncate">{{ t.name }}</bdi>
              </span>
            }
            <span class="text-caption text-muted">{{ name(c.grade) }} · {{ name(c.subject) }}</span>
            @if (c.rating; as rating) {
              <span class="num flex items-center gap-1.5 text-caption">
                <app-stars [value]="rating.average" [size]="14" />
                <strong class="font-semibold">{{ rating.average }}</strong>
                <span class="text-muted">({{ rating.count }})</span>
              </span>
            }
            <span class="mt-auto flex flex-wrap items-baseline justify-between gap-2">
              <span class="num text-caption text-muted">
                {{ c.unitCount | lxCount: 'courses.unitCount' }} ·
                {{ c.lessonCount | lxCount: 'courses.lessonCount' }}
              </span>
              @if (c.price) {
                <strong class="num text-body font-semibold">{{
                  c.price.pricePiasters | lxMoney
                }}</strong>
              }
            </span>
          </a>
        </li>
      }
    </ul>
  `,
})
export class PublicCourseGrid {
  private readonly language = inject(LanguageService);
  /** Whose page it is; on the explore page (M9.3) each card names its own teacher. */
  readonly slug = input('');
  readonly courses = input.required<(PublicCourseCard & { teacher?: ExploreTeacher })[]>();

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}

/** Published books as cards; each opens /t/:slug/b/:id. */
@Component({
  selector: 'app-public-book-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, BookCover, LxMoneyPipe],
  template: `
    <ul class="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-3 lg:grid-cols-5">
      @for (b of books(); track b.id) {
        <li>
          <a
            [routerLink]="['/t', b.teacher?.slug ?? slug(), 'b', b.id]"
            class="flex h-full flex-col gap-2.5 rounded-card bg-card p-3 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
          >
            <app-book-cover [url]="b.coverUrl" [title]="b.title" />
            <span class="flex flex-wrap gap-1">
              @if (b.samplePages) {
                <span
                  class="rounded-full bg-positive-soft px-2 py-0.5 text-tag font-medium text-positive"
                  >{{ 'publicPages.freeSample' | transloco }}</span
                >
              }
              @if (b.alsoPrinted) {
                <span
                  class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                  >{{ 'publicPages.printed' | transloco }}</span
                >
              }
            </span>
            <strong class="line-clamp-2 text-caption font-semibold break-words"
              ><bdi>{{ b.title }}</bdi></strong
            >
            @if (b.teacher; as t) {
              <bdi class="truncate text-tag">{{ t.name }}</bdi>
            }
            <span class="text-tag text-muted">{{ name(b.grade) }} · {{ name(b.subject) }}</span>
            @if (b.price) {
              <strong class="num mt-auto text-caption font-semibold">{{
                b.price.pricePiasters | lxMoney
              }}</strong>
            }
          </a>
        </li>
      }
    </ul>
  `,
})
export class PublicBookGrid {
  private readonly language = inject(LanguageService);
  /** As for courses. */
  readonly slug = input('');
  readonly books = input.required<(PublicBookCard & { teacher?: ExploreTeacher })[]>();

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }
}

/** Bundles on sale as cards (M8.2); each opens /t/:slug/p/:id. */
@Component({
  selector: 'app-public-bundle-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Icon, LxMoneyPipe],
  template: `
    <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
      @for (b of bundles(); track b.id) {
        <li>
          <a
            [routerLink]="['/t', slug(), 'p', b.id]"
            class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
          >
            <strong class="text-body font-semibold break-words"
              ><bdi>{{ b.title }}</bdi></strong
            >
            <ul class="m-0 flex list-none flex-col gap-1 p-0 text-caption text-muted">
              @for (i of b.items.slice(0, shown); track i.id) {
                <li class="flex items-center gap-1.5">
                  <app-icon
                    [name]="i.kind === 'COURSE' ? 'layers' : 'book'"
                    [size]="13"
                    class="flex-none"
                  />
                  <span class="min-w-0 truncate"
                    ><bdi>{{ i.title }}</bdi></span
                  >
                </li>
              }
              @if (b.items.length > shown) {
                <li class="num">
                  {{ 'publicPages.bundleMore' | transloco: { n: b.items.length - shown } }}
                </li>
              }
            </ul>
            <span class="num mt-auto flex flex-wrap items-baseline justify-end gap-2">
              @if (b.separatePiasters && b.separatePiasters > b.price.pricePiasters) {
                <s class="text-caption text-muted">{{ b.separatePiasters | lxMoney }}</s>
              }
              <strong class="text-body font-semibold">{{ b.price.pricePiasters | lxMoney }}</strong>
            </span>
          </a>
        </li>
      }
    </ul>
  `,
})
export class PublicBundleGrid {
  /** Items named on the card; the bundle's page shows all. */
  protected readonly shown = 4;
  readonly slug = input.required<string>();
  readonly bundles = input.required<PublicBundleCard[]>();
}
