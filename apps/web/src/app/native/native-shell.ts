import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter, map } from 'rxjs';
import { NotificationBell } from '../features/notifications/notification-bell';
import { NotificationsApi } from '../features/notifications/notifications.api';
import { Logo, TopTools } from '../layout/top-tools';
import { Icon, type IconName } from '../shared/ui/icon';

interface Tab {
  key: string;
  icon: IconName;
  link: string;
}

const STUDENT: Tab[] = [
  { key: 'nav.home', icon: 'home', link: '/learn' },
  { key: 'nav.library', icon: 'book', link: '/learn/library' },
  { key: 'nav.results', icon: 'exam', link: '/learn/results' },
  { key: 'nav.myHelp', icon: 'chat', link: '/learn/help' },
  { key: 'nav.account', icon: 'user', link: '/learn/account' },
];
const PARENT: Tab[] = [
  { key: 'app.children', icon: 'users', link: '/family' },
  { key: 'app.complaints', icon: 'flag', link: '/family/complaints' },
  { key: 'nav.account', icon: 'user', link: '/family/account' },
];

/** The signed-in layout of the phone app (M11.1): a short bar above, the sections within a thumb's reach below. */
@Component({
  selector: 'app-native-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, TranslocoPipe, Icon, Logo, TopTools, NotificationBell],
  template: `
    <div class="lx-app-shell mx-auto flex min-h-dvh max-w-[1100px] flex-col gap-4 px-4 pt-3">
      <header dir="rtl" class="flex items-center justify-between gap-4">
        <app-logo [height]="22" />
        <span class="flex items-center">
          <app-top-tools />
          <app-notification-bell [allLink]="base() + '/notifications'" />
        </span>
      </header>
      <main class="min-w-0 flex-1"><router-outlet /></main>
    </div>
    <nav
      [attr.aria-label]="'nav.sections' | transloco"
      class="lx-app-tabs fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card"
    >
      <div class="mx-auto grid max-w-[560px] auto-cols-fr grid-flow-col px-1">
        @for (tab of tabs(); track tab.link) {
          <a
            [routerLink]="tab.link"
            [attr.aria-current]="tab.link === active() ? 'page' : null"
            class="flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 no-underline"
            [class]="tab.link === active() ? 'font-semibold text-accent-text' : 'text-muted'"
          >
            <app-icon [name]="tab.icon" [size]="20" />
            <span class="max-w-full truncate text-tag">{{ tab.key | transloco }}</span>
          </a>
        }
      </div>
    </nav>
  `,
})
export class NativeShell {
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationsApi);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly base = computed(() =>
    this.url().startsWith('/family') ? '/family' : '/learn',
  );
  protected readonly tabs = computed(() => (this.base() === '/family' ? PARENT : STUDENT));
  /** The longest that fits, so a request's page keeps "Help" marked and home is only itself. */
  protected readonly active = computed(() => {
    const path = this.url().split(/[?#]/)[0] ?? '';
    const [home, ...others] = this.tabs();
    const inside = others.find((t) => path === t.link || path.startsWith(`${t.link}/`));
    if (inside) return inside.link;
    if (path.endsWith('/notifications')) return null;
    return path.startsWith('/learn/complaints') ? '/learn/help' : home?.link;
  });

  constructor() {
    // The bell's count is asked again on moving between pages.
    effect(() => {
      this.url();
      untracked(() => void this.notifications.refreshUnread(10_000));
    });
  }
}
