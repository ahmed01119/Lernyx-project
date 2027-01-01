import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../core/i18n/count.pipe';
import { Icon, type IconName } from '../shared/ui/icon';
import { splitForPhone } from './phone-nav-split';

/** One section as the shell hands it over: its address and count already worked out. */
export interface PhoneNavItem {
  key: string;
  icon: IconName;
  link: string;
  active: boolean;
  /** A shorter name for the bar, where the section's own does not fit. */
  shortKey?: string;
  count: number;
  /** The plural forms that read the count out. */
  countKey: string;
  /** Its place among the sections kept in the bar; the rest are under "More". */
  phone?: number;
}

/**
 * The top navigation where the sections do not fit side by side: four of them with their names,
 * and "More" opening the rest as a list. Used only for more than five sections.
 */
@Component({
  selector: 'app-phone-nav',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxCountPipe, Icon],
  host: {
    class: 'relative order-last block w-full',
    '(document:click)': 'outside($event)',
    '(document:keydown.escape)': 'escape()',
  },
  template: `
    @if (open()) {
      <!-- Sets the list apart from the page, whose cards have its colour. -->
      <div
        aria-hidden="true"
        class="fixed inset-0 z-20 bg-black/50"
        (click)="open.set(false)"
      ></div>
    }
    <nav
      [attr.aria-label]="'nav.sections' | transloco"
      class="relative rounded-full bg-card p-1 shadow-card"
      [class.z-30]="open()"
    >
      <div class="grid grid-cols-5">
        @for (item of split().bar; track item.key) {
          <a
            [routerLink]="item.link"
            [attr.aria-current]="item.active ? 'page' : null"
            class="relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 no-underline transition-colors duration-150"
            [class]="item.active ? 'bg-ink font-semibold text-on-ink' : 'text-muted hover:text-fg'"
            (click)="open.set(false)"
          >
            <app-icon [name]="item.icon" [size]="17" />
            <span class="max-w-full truncate text-[10.5px] leading-tight">{{
              item.shortKey ?? item.key | transloco
            }}</span>
            @if (item.count) {
              <span
                class="num absolute -top-0.5 end-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-on-accent"
                ><span aria-hidden="true">{{ short(item.count) }}</span
                ><span class="sr-only">{{ item.count | lxCount: item.countKey }}</span></span
              >
            }
          </a>
        }
        <button
          #more
          type="button"
          class="relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full border-0 px-1 transition-colors duration-150"
          [class]="
            moreActive()
              ? 'bg-ink font-semibold text-on-ink'
              : 'bg-transparent text-muted hover:text-fg'
          "
          [attr.aria-expanded]="open()"
          aria-controls="phone-nav-more"
          (click)="open.set(!open())"
        >
          <app-icon [name]="open() ? 'close' : 'menu'" [size]="17" />
          <span class="text-[10.5px] leading-tight">{{ 'nav.more' | transloco }}</span>
          @if (moreCount(); as n) {
            <span
              class="num absolute -top-0.5 end-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-on-accent"
              ><span aria-hidden="true">{{ short(n) }}</span
              ><span class="sr-only">{{ 'nav.moreWaiting' | transloco: { n } }}</span></span
            >
          }
        </button>
      </div>

      <div
        id="phone-nav-more"
        [hidden]="!open()"
        class="absolute inset-x-0 top-full mt-2 max-h-[70vh] overflow-y-auto rounded-card bg-card p-2 shadow-card ring-1 ring-line"
      >
        <div class="grid grid-cols-2 gap-1 sm:grid-cols-3">
          @for (item of split().more; track item.key) {
            <a
              [routerLink]="item.link"
              [attr.aria-current]="item.active ? 'page' : null"
              class="flex min-h-11 min-w-0 items-center gap-2.5 rounded-row px-3 py-2 text-caption no-underline"
              [class]="item.active ? 'bg-ink font-semibold text-on-ink' : 'text-fg hover:bg-row'"
              (click)="open.set(false)"
            >
              <app-icon [name]="item.icon" [size]="17" />
              <span class="min-w-0 flex-1">{{ item.key | transloco }}</span>
              @if (item.count) {
                <span
                  class="num flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-on-accent"
                  ><span aria-hidden="true">{{ short(item.count) }}</span
                  ><span class="sr-only">{{ item.count | lxCount: item.countKey }}</span></span
                >
              }
            </a>
          }
        </div>
      </div>
    </nav>
  `,
})
export class PhoneNav {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly moreButton = viewChild.required<ElementRef<HTMLButtonElement>>('more');

  readonly items = input.required<PhoneNavItem[]>();

  protected readonly open = signal(false);
  protected readonly split = computed(() => splitForPhone(this.items()));
  protected readonly moreActive = computed(() => this.split().more.some((i) => i.active));
  /** What waits in the sections under "More", so nothing is missed while it is closed. */
  protected readonly moreCount = computed(() =>
    this.split().more.reduce((sum, i) => sum + i.count, 0),
  );

  protected short(n: number): string {
    return n > 99 ? '99+' : String(n);
  }

  protected outside(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  protected escape(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.moreButton().nativeElement.focus();
  }
}
