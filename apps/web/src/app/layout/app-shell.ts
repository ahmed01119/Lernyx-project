import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter, map, startWith } from 'rxjs';
import { AuthService } from '../core/auth/auth.service';
import { LanguageService } from '../core/i18n/language.service';
import { ThemeService } from '../core/theme/theme.service';
import { WorkspaceContext } from '../core/workspace/workspace-context';
import { Icon, type IconName } from '../shared/ui/icon';
import { Logo } from './top-tools';

interface NavItem {
  key: string;
  icon: IconName;
  /** Path under the area's base (empty = the area's home). */
  path: string;
}

/**
 * Sections shown in the top navigation. An item is added here only when its feature is built and
 * backed by data (D71); M0.6 has the home page and the account page.
 */
const NAV: NavItem[] = [
  { key: 'nav.home', icon: 'home', path: '' },
  { key: 'nav.account', icon: 'user', path: 'account' },
];

/**
 * The signed-in layout (round 6): logo, centred pill navigation with a sliding dark indicator,
 * the user's avatar, and a floating dark icon rail with the quick tools. On small screens the
 * rail folds into the header.
 */
@Component({
  selector: 'app-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, TranslocoPipe, Icon, Logo],
  template: `
    <div class="mx-auto flex min-h-screen max-w-[1360px] flex-col gap-5 px-4 pt-5 pb-10 sm:px-6">
      <!-- The bars keep the Arabic arrangement in both languages (D73); only their labels change.
           The page content below follows the language. -->
      <header dir="rtl" class="flex flex-wrap items-center justify-between gap-4">
        <app-logo class="min-w-[150px]" />

        <nav
          [attr.aria-label]="'nav.sections' | transloco"
          class="relative order-last grid w-full rounded-full bg-card p-1 shadow-card md:order-none md:w-auto md:min-w-[320px]"
          [style.grid-template-columns]="'repeat(' + nav.length + ', minmax(0, 1fr))'"
        >
          <span
            aria-hidden="true"
            class="absolute inset-y-1 start-1 rounded-full bg-ink transition-transform duration-[360ms] ease-lx"
            [style.width]="'calc((100% - 8px) / ' + nav.length + ')'"
            [style.transform]="indicator()"
          ></span>
          @for (item of nav; track item.key; let i = $index) {
            <a
              [routerLink]="link(item)"
              [attr.aria-current]="i === activeIndex() ? 'page' : null"
              class="relative flex h-9 items-center justify-center gap-2 rounded-full px-4 text-caption whitespace-nowrap no-underline transition-colors duration-150"
              [class]="
                i === activeIndex() ? 'font-semibold text-on-ink' : 'text-muted hover:text-fg'
              "
            >
              {{ item.key | transloco }}
            </a>
          }
        </nav>

        <div class="flex min-w-[150px] items-center justify-end gap-2">
          <div class="flex items-center gap-2 md:hidden">
            <button
              type="button"
              (click)="language.toggle()"
              [attr.aria-label]="'common.switchLanguage' | transloco"
              class="h-9 rounded-full border-0 bg-card px-3 text-caption shadow-card"
            >
              {{ 'common.otherLanguage' | transloco }}
            </button>
            <button
              type="button"
              (click)="theme.toggle($event)"
              [attr.aria-label]="'common.toggleTheme' | transloco"
              class="flex size-9 items-center justify-center rounded-full border-0 bg-card shadow-card"
            >
              <app-icon [name]="theme.dark() ? 'sun' : 'moon'" [size]="17" />
            </button>
          </div>
          @if (user(); as u) {
            <span class="hidden flex-col items-end leading-tight sm:flex">
              <bdi class="max-w-[180px] truncate text-caption font-medium" [title]="u.fullName">{{
                u.fullName
              }}</bdi>
              @if (workspaceName()) {
                <bdi class="max-w-[180px] truncate text-tag text-muted">{{ workspaceName() }}</bdi>
              }
            </span>
            <span
              aria-hidden="true"
              class="flex size-9 items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
              >{{ initial() }}</span
            >
          }
        </div>
      </header>

      <div dir="rtl" class="flex flex-1 items-start gap-5">
        <nav
          [attr.aria-label]="'nav.tools' | transloco"
          class="sticky top-5 hidden w-14 flex-none flex-col items-center gap-1.5 rounded-[28px] bg-rail py-3 md:flex"
        >
          <button
            type="button"
            (click)="language.toggle()"
            [attr.aria-label]="'common.switchLanguage' | transloco"
            [title]="'common.switchLanguage' | transloco"
            class="flex size-10 items-center justify-center rounded-full border-0 bg-transparent text-tag font-semibold text-rail-icon transition-colors duration-150 hover:bg-rail-active hover:text-white"
          >
            {{ language.lang() === 'ar' ? 'EN' : 'ع' }}
          </button>
          <button
            type="button"
            (click)="theme.toggle($event)"
            [attr.aria-label]="'common.toggleTheme' | transloco"
            [title]="'common.toggleTheme' | transloco"
            [attr.aria-pressed]="theme.dark()"
            class="flex size-10 items-center justify-center rounded-full border-0 bg-transparent text-rail-icon transition-colors duration-150 hover:bg-rail-active hover:text-white"
          >
            <app-icon [name]="theme.dark() ? 'sun' : 'moon'" />
          </button>
          <span class="my-1 h-px w-6 bg-rail-active"></span>
          <button
            type="button"
            (click)="signOut()"
            [attr.aria-label]="'common.signOut' | transloco"
            [title]="'common.signOut' | transloco"
            class="flex size-10 items-center justify-center rounded-full border-0 bg-transparent text-rail-icon transition-colors duration-150 hover:bg-rail-active hover:text-white"
          >
            <app-icon name="logout" class="rtl:-scale-x-100" />
          </button>
        </nav>

        <main [attr.dir]="language.dir()" class="min-w-0 flex-1">
          <router-outlet />
        </main>
      </div>
    </div>
  `,
})
export class AppShell {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceContext);
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);

  protected readonly nav = NAV;
  protected readonly user = this.auth.user;
  protected readonly initial = computed(() => this.user()?.fullName.trim().charAt(0) ?? '');
  protected readonly workspaceName = computed(() => this.workspace.access()?.workspace.name ?? '');

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  /** The area's base URL, e.g. /learn or /w/my-slug. */
  private readonly base = computed(() => {
    this.url();
    const segments = this.route.snapshot.pathFromRoot
      .flatMap((r) => r.url.map((s) => s.path))
      .filter(Boolean);
    return '/' + segments.join('/');
  });

  protected readonly activeIndex = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    const rest = path.slice(this.base().length).replace(/^\//, '');
    const index = NAV.findIndex((item) => item.path && rest.startsWith(item.path));
    return index === -1 ? 0 : index;
  });

  /** The bar is always right-to-left (D73), so the indicator moves towards the left. */
  protected readonly indicator = computed(() => `translateX(${this.activeIndex() * -100}%)`);

  protected link(item: NavItem): string {
    return item.path ? `${this.base()}/${item.path}` : this.base();
  }

  protected async signOut(): Promise<void> {
    await this.auth.logout();
    this.workspace.close();
    await this.router.navigate(['/auth/login']);
  }
}
