import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import type { OpenPage, PageSource } from './pdf-pages';

/** The widest a page gets at 100%. */
const FIT_MAX = 860;
/** Pages drawn at once; the rest wait their turn. */
const AT_ONCE = 3;
/** Pages kept drawn, so memory stays small in a long book. */
const DRAWN_MAX = 10;
/** Flying past pages does not load them: only where the reader settles. */
const SETTLE_MS = 140;
/** After too many pages in a minute, how long until the next try. */
const SLOW_DOWN_MS = 8000;

interface Slot {
  state: 'loading' | 'drawn' | 'waiting' | 'failed';
  /** Drawn at this width. */
  width: number;
  page?: OpenPage;
  cancel?: () => void;
}

/**
 * A book's pages under one another (M2.4b). Every page has its place from the start, so the
 * scroll bar and "go to page" are right before anything is loaded; pages are fetched and drawn as
 * they come near.
 */
@Component({
  selector: 'app-page-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'block min-h-0' },
  template: `
    <div
      #scroller
      class="relative h-full overflow-auto overscroll-contain outline-none [overflow-anchor:none]"
      tabindex="0"
      role="region"
      [attr.aria-label]="'reader.pages' | transloco"
      (scroll)="onScroll()"
      (contextmenu)="$event.preventDefault()"
    >
      <!-- One direction in both languages, so a zoomed page scrolls the same way. -->
      <div class="flex w-max min-w-full flex-col items-center gap-3 px-2 py-3" dir="ltr">
        @for (size of sizes(); track $index; let i = $index) {
          <!-- No transition, not even the tiny one of "reduce motion": places are read right after. -->
          <div
            class="relative flex-none overflow-hidden rounded-[6px] bg-white shadow-card transition-none"
            [attr.data-page]="i + 1"
            [style.width.px]="width()"
            [style.aspect-ratio]="size[0] + ' / ' + size[1]"
          >
            <canvas
              class="absolute inset-0 size-full"
              role="img"
              [attr.aria-label]="'reader.pageN' | transloco: { n: i + 1 }"
            ></canvas>
            @if (notes()[i + 1]; as note) {
              <div
                class="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-caption text-[#5c6060]"
                [dir]="dir()"
              >
                @if (note === 'loading') {
                  <span class="num text-title font-semibold text-black/10">{{ i + 1 }}</span>
                } @else {
                  <span>{{ note | transloco }}</span>
                  <!-- Too fast: it carries on by itself. -->
                  @if (note !== 'reader.slowDown') {
                    <button
                      type="button"
                      class="cursor-pointer rounded-full border-0 bg-[#1d1f1f] px-4 py-2 text-caption font-semibold text-white"
                      (click)="retry(i + 1)"
                    >
                      {{ 'common.retry' | transloco }}
                    </button>
                  }
                }
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class PageViewer {
  readonly source = input.required<PageSource>();
  /** Every page's width and height. */
  readonly sizes = input.required<[number, number][]>();
  readonly zoom = input(1);
  readonly startAt = input(1);
  readonly dir = input<'rtl' | 'ltr'>('rtl');
  /** The page being read. */
  readonly page = output<number>();
  /** The server refused a page: the parent may close the book. */
  readonly refused = output<string>();

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly room = signal(0);
  protected readonly width = computed(() =>
    Math.round(Math.min(Math.max(this.room() - 16, 200), FIT_MAX) * this.zoom()),
  );
  /** What a page without a picture shows: `loading`, or a message to translate. */
  protected readonly notes = signal<Record<number, string>>({});

  private readonly injector = inject(Injector);
  private readonly slots = new Map<number, Slot>();
  private near: number[] = [];
  private current = 0;
  private settle?: ReturnType<typeof setTimeout>;
  private again?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor() {
    const resize = new ResizeObserver(() => {
      if (this.scroller().nativeElement.clientWidth !== this.room()) {
        this.keepPlace(() => this.measure());
      }
    });
    afterNextRender(() => {
      this.measure();
      this.whenSized(() => {
        this.goTo(this.startAt());
        this.onScroll();
        resize.observe(this.scroller().nativeElement);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.closed = true;
      resize.disconnect();
      clearTimeout(this.settle);
      clearTimeout(this.again);
      for (const n of [...this.slots.keys()]) this.drop(n);
    });
  }

  /** Puts a page at the top. */
  goTo(number: number): void {
    const el = this.element(number);
    if (el) this.scroller().nativeElement.scrollTop = el.offsetTop - 12;
  }

  /** Runs a change of size and stays at the same spot of the same page. */
  keepPlace(change: () => void): void {
    const box = this.scroller().nativeElement;
    const el = this.element(this.current || 1);
    const share = el ? (box.scrollTop - el.offsetTop) / (el.offsetHeight || 1) : 0;
    change();
    this.whenSized(() => {
      if (el) box.scrollTop = el.offsetTop + share * el.offsetHeight;
      // Zoomed in: the middle of the page, not its edge.
      box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
      this.onScroll();
    });
  }

  /** After the pages took their new width: a place measured earlier would be the wrong page. */
  private whenSized(then: () => void): void {
    afterNextRender(() => !this.closed && then(), { injector: this.injector });
  }

  protected onScroll(): void {
    const box = this.scroller().nativeElement;
    const found = this.pageAt(box.scrollTop + box.clientHeight * 0.4);
    if (found !== this.current) {
      this.current = found;
      this.page.emit(found);
    }
    clearTimeout(this.settle);
    this.settle = setTimeout(() => this.load(), SETTLE_MS);
  }

  protected retry(number: number): void {
    this.drop(number);
    this.load();
  }

  private measure(): void {
    this.room.set(this.scroller().nativeElement.clientWidth);
  }

  private element(number: number): HTMLElement | null {
    return this.scroller().nativeElement.querySelector(`[data-page="${number}"]`);
  }

  /** The page at a height: pages are in order, so half of them is left out at each step. */
  private pageAt(top: number): number {
    const all = this.scroller().nativeElement.querySelectorAll<HTMLElement>('[data-page]');
    let [low, high] = [0, all.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (all[middle].offsetTop <= top) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  }

  /** Draws what is on the screen first, then a page after and before it. */
  private load(): void {
    if (this.closed) return;
    const box = this.scroller().nativeElement;
    const first = this.pageAt(box.scrollTop);
    const last = this.pageAt(box.scrollTop + box.clientHeight);
    const wanted: number[] = [];
    for (let n = first; n <= last; n++) wanted.push(n);
    wanted.push(last + 1, first - 1);
    this.near = wanted.filter((n) => n >= 1 && n <= this.sizes().length);

    // Far pages give their memory back, the farthest first; those still loading are let go.
    const far = [...this.slots.keys()]
      .filter((n) => !this.near.includes(n))
      .sort((a, b) => Math.abs(b - this.current) - Math.abs(a - this.current));
    for (const n of far) {
      if (this.slots.size > DRAWN_MAX || this.slots.get(n)?.state === 'loading') this.drop(n);
    }
    this.next();
  }

  private next(): void {
    if (this.closed) return;
    const width = this.width();
    for (const n of this.near) {
      const loading = [...this.slots.values()].filter((s) => s.state === 'loading').length;
      if (loading >= AT_ONCE) return;
      const slot = this.slots.get(n);
      if (!slot || (slot.state === 'drawn' && slot.width !== width)) void this.draw(n, width, slot);
    }
  }

  private async draw(number: number, width: number, before?: Slot): Promise<void> {
    const slot: Slot = { state: 'loading', width, page: before?.page };
    this.slots.set(number, slot);
    if (!before) this.note(number, 'loading');
    const mine = () => !this.closed && this.slots.get(number) === slot;
    try {
      const page = slot.page ?? (await this.source().open(number));
      if (!mine()) {
        page.close();
        return;
      }
      slot.page = page;
      const canvas = this.element(number)?.querySelector('canvas');
      if (!canvas) return;
      // Drawn aside and put in place at once: zooming shows the old picture until then.
      const aside = document.createElement('canvas');
      const { done, cancel } = page.draw(aside, width);
      slot.cancel = cancel;
      await done;
      slot.cancel = undefined;
      if (!mine()) return;
      canvas.width = aside.width;
      canvas.height = aside.height;
      canvas.getContext('2d')?.drawImage(aside, 0, 0);
      aside.width = aside.height = 0;
      slot.state = 'drawn';
      this.note(number, null);
    } catch (error) {
      if (!mine()) return;
      this.failed(number, slot, error);
    }
    this.next();
  }

  private failed(number: number, slot: Slot, error: unknown): void {
    const e = toApiError(error);
    if (e.status === 429) {
      // Turned pages very quickly: carries on by itself after a moment.
      slot.state = 'waiting';
      this.note(number, 'reader.slowDown');
      clearTimeout(this.again);
      this.again = setTimeout(() => {
        for (const [n, s] of [...this.slots]) if (s.state === 'waiting') this.drop(n);
        this.load();
      }, SLOW_DOWN_MS);
      return;
    }
    slot.state = 'failed';
    this.note(number, e.status || e.code === 'NETWORK' ? e.messageKey : 'reader.pageFailed');
    if ([401, 403, 404, 409].includes(e.status)) this.refused.emit(e.code);
  }

  private drop(number: number): void {
    const slot = this.slots.get(number);
    if (!slot) return;
    this.slots.delete(number);
    slot.cancel?.();
    slot.page?.close();
    if (this.closed) return;
    const canvas = this.element(number)?.querySelector('canvas');
    if (canvas) canvas.width = canvas.height = 0;
    this.note(number, null);
  }

  private note(number: number, text: string | null): void {
    this.notes.update((all) => {
      const next = { ...all };
      if (text) next[number] = text;
      else delete next[number];
      return next;
    });
  }
}
