import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { NotificationItem } from '@edu/shared';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { NATIVE_APP } from '../../core/native/native-app';
import { Icon } from '../../shared/ui/icon';
import { NotificationRow } from './notification-row';
import { NotificationsApi } from './notifications.api';

/** How often an open tab asks for the unread count. */
const POLL_MS = 60_000;

/**
 * The bell (M4.2): the unread count on it, and the latest notifications in a panel under it.
 * `variant` fits it to the dark side rail or to the header on small screens, where the panel
 * spans the screen under the header.
 */
@Component({
  selector: 'app-notification-bell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe, NotificationRow, RouterLink],
  host: {
    class: 'relative',
    '(document:click)': 'outside($event)',
    '(document:keydown.escape)': 'close()',
  },
  template: `
    <button
      type="button"
      (click)="toggle()"
      [attr.aria-expanded]="open()"
      aria-haspopup="dialog"
      [attr.aria-label]="label() || ('notifications.title' | transloco)"
      [title]="'notifications.title' | transloco"
      class="relative flex items-center justify-center rounded-full border-0 bg-transparent transition-colors duration-150"
      [class]="
        variant() === 'rail'
          ? 'size-10 text-rail-icon hover:bg-rail-active hover:text-white'
          : 'size-9 text-muted hover:bg-row hover:text-fg active:scale-[0.97]'
      "
    >
      <app-icon name="bell" [size]="variant() === 'rail' ? 20 : 18" />
      @if (api.unread(); as n) {
        <span
          aria-hidden="true"
          class="num absolute -top-0.5 -end-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-on-accent"
          >{{ n > 99 ? '99+' : n }}</span
        >
      }
    </button>

    @if (open()) {
      <div
        role="dialog"
        [attr.aria-label]="'notifications.title' | transloco"
        [attr.dir]="language.dir()"
        class="z-40 flex max-h-[min(560px,80vh)] flex-col overflow-hidden rounded-card bg-card shadow-card ring-1 ring-line"
        [class]="
          variant() === 'rail'
            ? 'absolute top-0 start-full ms-3 w-[380px]'
            : 'fixed inset-x-4 top-[calc(72px+var(--lx-safe-top,0px))] mx-auto max-w-[380px]'
        "
      >
        <div class="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 class="m-0 text-body font-semibold">{{ 'notifications.title' | transloco }}</h2>
          @if (api.unread()) {
            <button
              type="button"
              (click)="readAll()"
              class="border-0 bg-transparent p-0 text-tag font-medium text-accent-text hover:underline"
            >
              {{ 'notifications.readAll' | transloco }}
            </button>
          }
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          @if (failed()) {
            <p class="m-0 px-4 py-8 text-center text-caption text-muted">
              {{ 'notifications.loadError' | transloco }}
            </p>
          } @else if (items() === null) {
            <div class="flex flex-col gap-3 p-4" aria-busy="true">
              @for (i of [0, 1, 2]; track i) {
                <span class="lx-skeleton h-12 w-full"></span>
              }
            </div>
          } @else if (items()!.length === 0) {
            <div class="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <span class="flex size-11 items-center justify-center rounded-full bg-row text-muted">
                <app-icon name="bell" [size]="20" />
              </span>
              <p class="m-0 text-caption font-semibold">{{ 'notifications.empty' | transloco }}</p>
              <p class="m-0 text-tag text-muted">{{ emptyHint | transloco }}</p>
            </div>
          } @else {
            <ul class="m-0 list-none p-1.5">
              @for (item of items(); track item.id) {
                <li>
                  <button
                    type="button"
                    (click)="openItem(item)"
                    class="w-full rounded-row border-0 bg-transparent p-2.5 text-start hover:bg-row"
                  >
                    <app-notification-row [item]="item" />
                  </button>
                </li>
              }
            </ul>
          }
        </div>
        <a
          [routerLink]="allLink()"
          (click)="close()"
          class="border-t border-line px-4 py-3 text-center text-caption font-medium text-fg no-underline hover:bg-row"
          >{{ 'notifications.seeAll' | transloco }}</a
        >
      </div>
    }
  `,
})
export class NotificationBell {
  protected readonly api = inject(NotificationsApi);
  /** The app sells nothing and has no receipts (D124). */
  protected readonly emptyHint = inject(NATIVE_APP) ? 'app.newsEmpty' : 'notifications.emptyHint';
  protected readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly count = new LxCountPipe();

  readonly variant = input<'rail' | 'header'>('header');
  /** The full list's address in this area, e.g. /learn/notifications. */
  readonly allLink = input.required<string>();

  protected readonly open = signal(false);
  protected readonly items = signal<NotificationItem[] | null>(null);
  protected readonly failed = signal(false);

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    void this.api.refreshUnread(10_000);
    const timer = setInterval(() => {
      // Two bells may be on the page (rail and header): the gap keeps it to one ask.
      if (document.visibilityState === 'visible') void this.api.refreshUnread(POLL_MS - 5_000);
    }, POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected label(): string {
    const n = this.api.unread() ?? 0;
    return n ? this.count.transform(n, 'notifications.unreadCount') : '';
  }

  protected toggle(): void {
    if (this.open()) return this.close();
    this.open.set(true);
    void this.load();
  }

  close(): void {
    this.open.set(false);
  }

  protected outside(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close();
  }

  private async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.items.set((await this.api.page(undefined, 8)).data);
    } catch {
      this.failed.set(true);
    }
  }

  protected async readAll(): Promise<void> {
    await this.api.markRead();
    this.items.update((list) => list?.map((i) => ({ ...i, read: true })) ?? null);
  }

  protected async openItem(item: NotificationItem): Promise<void> {
    this.close();
    if (!item.read) {
      this.items.update(
        (list) => list?.map((i) => (i.id === item.id ? { ...i, read: true } : i)) ?? null,
      );
      void this.api.markRead([item.id]).catch(() => undefined);
    }
    if (item.link) await this.router.navigateByUrl(item.link);
  }
}
