import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState } from '../../shared/ui/states';
import { LearnApi } from '../learn/learn.api';
import { bookSampleUrl, PublicApi } from '../public/public.api';
import { PageViewer } from './page-viewer';
import { type PageSource, separatePages, wholeFile } from './pdf-pages';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
/** The place is saved once the reader stays on a page. */
const SAVE_MS = 1500;

interface OpenBook {
  title: string;
  sizes: [number, number][];
  source: PageSource;
  page: number;
  preview: boolean;
}

/**
 * The book reader (M2.4b): /t/:slug/b/:bookId/read for its holders (and the team, as a preview),
 * and /t/:slug/b/:bookId/sample, its free pages, for anyone.
 */
@Component({
  selector: 'app-reader-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Button, Icon, EmptyState, ErrorState, PageViewer],
  host: { class: 'flex h-dvh flex-col bg-canvas text-fg print:hidden' },
  template: `
    <header class="z-10 flex flex-none items-center gap-2 bg-card px-3 py-2 shadow-card sm:px-5">
      <a
        class="lx-icon-btn"
        [routerLink]="back()"
        [attr.aria-label]="backLabel() | transloco"
        [title]="backLabel() | transloco"
      >
        <app-icon name="arrow-back" [size]="18" class="rtl:-scale-x-100" />
      </a>
      <div class="flex min-w-0 flex-1 flex-col leading-tight">
        <h1 class="m-0 truncate text-body font-semibold">
          <bdi>{{ book()?.title }}</bdi>
        </h1>
        @if (sample()) {
          <span class="text-tag text-muted">{{ 'publicPages.freeSample' | transloco }}</span>
        } @else if (book()?.preview) {
          <span class="truncate text-tag text-muted">{{ 'reader.preview' | transloco }}</span>
        }
      </div>
      @if (book(); as b) {
        <form
          class="num flex items-center gap-1.5 text-caption text-muted"
          dir="ltr"
          (submit)="$event.preventDefault(); go(pageBox)"
        >
          <input
            #pageBox
            class="lx-input num h-9 w-14 px-2 text-center"
            inputmode="numeric"
            autocomplete="off"
            [value]="page()"
            [attr.aria-label]="'reader.goTo' | transloco"
            (focus)="pageBox.select()"
            (change)="go(pageBox)"
          />
          <span class="whitespace-nowrap">/ {{ b.sizes.length }}</span>
        </form>
        <div class="flex items-center" dir="ltr">
          <button
            type="button"
            class="lx-icon-btn"
            [disabled]="zoom() === zooms[0]"
            [attr.aria-label]="'reader.zoomOut' | transloco"
            (click)="step(-1)"
          >
            <app-icon name="minus" [size]="17" />
          </button>
          <span class="num hidden w-11 text-center text-caption text-muted sm:inline"
            >{{ zoom() * 100 }}%</span
          >
          <button
            type="button"
            class="lx-icon-btn"
            [disabled]="zoom() === zooms.at(-1)"
            [attr.aria-label]="'reader.zoomIn' | transloco"
            (click)="step(1)"
          >
            <app-icon name="plus" [size]="17" />
          </button>
        </div>
        @if (canFill) {
          <button
            type="button"
            class="lx-icon-btn"
            [attr.aria-label]="'learn.fullscreen' | transloco"
            [title]="'learn.fullscreen' | transloco"
            (click)="fill()"
          >
            <app-icon name="expand" [size]="17" />
          </button>
        }
      }
    </header>
    @if (book(); as b) {
      <!-- How far into the book. -->
      <div class="h-0.5 flex-none bg-row" aria-hidden="true">
        <span
          class="block h-full bg-accent transition-[width] duration-300"
          [style.width.%]="(page() / b.sizes.length) * 100"
        ></span>
      </div>
    }

    @if (locked()) {
      <section class="m-4 rounded-card bg-card shadow-card">
        <app-empty-state
          icon="lock"
          [title]="'reader.locked' | transloco"
          [body]="'reader.lockedBody' | transloco"
        >
          <a appButton variant="accent" class="mt-2" [routerLink]="['/t', slug(), 'b', bookId()]">{{
            'reader.toBook' | transloco
          }}</a>
        </app-empty-state>
      </section>
    } @else if (loadError(); as e) {
      <section class="m-4 rounded-card bg-card shadow-card">
        <app-error-state [messageKey]="e" (retry)="load()" />
      </section>
    } @else if (book(); as b) {
      @if (changed()) {
        <p
          class="m-0 flex-none bg-ink px-4 py-2 text-center text-caption text-on-ink"
          role="status"
        >
          {{ 'reader.changed' | transloco }}
        </p>
      }
      <!-- Keyed by the source: a new file starts a new viewer. -->
      @for (source of [b.source]; track source) {
        <app-page-viewer
          class="flex-1"
          [source]="source"
          [sizes]="b.sizes"
          [zoom]="zoom()"
          [startAt]="b.page"
          [dir]="language.dir()"
          (page)="onPage($event)"
          (refused)="onRefused($event)"
        />
      }
    } @else {
      <div class="flex flex-1 items-start justify-center overflow-hidden p-3" aria-busy="true">
        <span
          class="block aspect-[3/4] w-full max-w-[860px] animate-pulse rounded-[6px] bg-card shadow-card"
        ></span>
        <span class="sr-only">{{ 'reader.opening' | transloco }}</span>
      </div>
    }
  `,
})
export class ReaderPage {
  private readonly learn = inject(LearnApi);
  private readonly publicApi = inject(PublicApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly language = inject(LanguageService);

  /** Route parameters; `mode` is `sample` in the sample's route data. */
  readonly slug = input.required<string>();
  readonly bookId = input.required<string>();
  readonly mode = input<string>();

  protected readonly sample = computed(() => this.mode() === 'sample');
  protected readonly book = signal<OpenBook | null>(null);
  /** Back to the shelf for a student; to the book's page from a sample or a preview. */
  private readonly toShelf = computed(() => !this.sample() && !this.book()?.preview);
  protected readonly back = computed(() =>
    this.toShelf() ? ['/learn/library'] : ['/t', this.slug(), 'b', this.bookId()],
  );
  protected readonly backLabel = computed(() =>
    this.toShelf() ? 'library.title' : 'reader.toBook',
  );
  protected readonly page = signal(1);
  protected readonly zooms = ZOOMS;
  protected readonly zoom = signal(1);
  protected readonly locked = signal(false);
  protected readonly changed = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly canFill = document.fullscreenEnabled;

  private readonly viewer = viewChild(PageViewer);
  private saving?: ReturnType<typeof setTimeout>;
  private saved = 0;
  private asked = 0;

  constructor() {
    effect(() => {
      this.slug();
      this.bookId();
      this.mode();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.asked++;
      this.savePlace();
      this.book()?.source.close();
    });
  }

  protected async load(): Promise<void> {
    const mine = ++this.asked;
    this.loadError.set(null);
    this.locked.set(false);
    this.book()?.source.close();
    this.book.set(null);
    try {
      const opened = await (this.sample() ? this.openSample() : this.openBook());
      if (mine !== this.asked) {
        opened.source.close();
        return;
      }
      this.saved = opened.page;
      this.page.set(opened.page);
      this.book.set(opened);
    } catch (error) {
      if (mine !== this.asked) return;
      const e = toApiError(error);
      if (e.code === 'BOOK_LOCKED') this.locked.set(true);
      // Errors of pdf.js while fetching the sample are not the API's.
      else this.loadError.set(e.status ? e.messageKey : 'errors.NETWORK');
    }
  }

  private async openBook(): Promise<OpenBook> {
    const [slug, id] = [this.slug(), this.bookId()];
    const reading = await this.learn.openBook(slug, id);
    return {
      title: reading.book.title,
      sizes: reading.pages,
      source: separatePages((n) => this.learn.bookPage(slug, id, n, reading.file)),
      page: reading.page,
      preview: reading.preview,
    };
  }

  private async openSample(): Promise<OpenBook> {
    const [slug, id] = [this.slug(), this.bookId()];
    const { title } = await this.publicApi.book(slug, id);
    const { source, sizes } = await wholeFile(bookSampleUrl(slug, id));
    return { title, sizes, source, page: 1, preview: false };
  }

  protected onPage(number: number): void {
    this.page.set(number);
    clearTimeout(this.saving);
    this.saving = setTimeout(() => this.savePlace(), SAVE_MS);
  }

  /** The server said no to a page: access ended, or the teacher replaced the file. */
  protected onRefused(code: string): void {
    if (code === 'BOOK_FILE_CHANGED') {
      this.changed.set(true);
      void this.load();
    } else if (code === 'BOOK_LOCKED') {
      this.locked.set(true);
    }
  }

  protected go(box: HTMLInputElement): void {
    // Arabic digits are fine too.
    const typed = box.value.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
    const number = typed ? Math.round(Number(typed)) : NaN;
    const last = this.book()?.sizes.length ?? 1;
    const target = Number.isFinite(number) ? Math.min(Math.max(number, 1), last) : this.page();
    this.page.set(target);
    // The same page again leaves the signal as it was, so the box is put right by hand.
    box.value = String(target);
    if (Number.isFinite(number)) this.viewer()?.goTo(target);
  }

  protected step(by: 1 | -1): void {
    const next = ZOOMS[ZOOMS.indexOf(this.zoom()) + by];
    if (next) this.viewer()?.keepPlace(() => this.zoom.set(next));
  }

  protected fill(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void this.host.nativeElement.requestFullscreen().catch(() => undefined);
  }

  private savePlace(): void {
    clearTimeout(this.saving);
    const b = this.book();
    const page = this.page();
    if (!b || this.sample() || b.preview || this.locked() || page === this.saved) return;
    this.saved = page;
    // Missing one is harmless: the next page saves again.
    this.learn.saveBookPlace(this.slug(), this.bookId(), page).catch(() => undefined);
  }
}
