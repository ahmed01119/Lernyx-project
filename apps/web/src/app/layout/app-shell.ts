import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AdminAccess } from '../core/admin/admin-access';
import { filter, map, startWith } from 'rxjs';
import { AuthService } from '../core/auth/auth.service';
import { LxCountPipe } from '../core/i18n/count.pipe';
import { LanguageService } from '../core/i18n/language.service';
import { ThemeService } from '../core/theme/theme.service';
import { WorkspaceContext } from '../core/workspace/workspace-context';
import type { Permission } from '@edu/shared';
import { ComplaintsApi } from '../features/complaints/complaints.api';
import { OwnPlatformApi } from '../features/own-platform/own-platform.api';
import { ReviewsApi } from '../features/reviews/reviews.api';
import { BookingsApi } from '../features/centers/bookings.api';
import { SafetyApi } from '../features/safety/safety.api';
import { ReceiptsApi } from '../features/receipts/receipts.api';
import { HelpDeskApi } from '../features/help/help.api';
import { NotificationBell } from '../features/notifications/notification-bell';
import { NotificationsApi } from '../features/notifications/notifications.api';
import { Icon, type IconName } from '../shared/ui/icon';
import { PlatformContext } from '../core/platform/platform-context';
import { PhoneNav, type PhoneNavItem } from './phone-nav';
import { PoweredBy } from './powered-by';
import { Logo, TopTools } from './top-tools';
import { WorkspaceSwitcher } from './workspace-switcher';

interface NavItem {
  key: string;
  icon: IconName;
  /** Path under the area's base (empty = the area's home). */
  path: string;
  /** Shown only in the workspace console, to members holding this permission. */
  permission?: Permission;
  /** Shown only in this area. */
  base?: string;
  /** An address outside the area (e.g. the admin area from a console). */
  href?: string;
  /** Shown only in a center's console (M5.1). */
  centerOnly?: boolean;
  /** Its place among the four kept in the phone bar; the others are under "More". */
  phone?: number;
  /** A shorter name for the phone bar. */
  shortKey?: string;
}

/**
 * Sections shown in the top navigation. An item is added here only when its feature is built and
 * backed by data (D71).
 */
const NAV: NavItem[] = [
  { key: 'nav.home', phone: 1, icon: 'home', path: '' },
  { key: 'nav.branches', icon: 'building', path: 'branches', centerOnly: true },
  { key: 'nav.groups', icon: 'users', path: 'groups', centerOnly: true },
  {
    key: 'nav.bookings',
    icon: 'inbox',
    path: 'bookings',
    permission: 'centers.student.register',
    centerOnly: true,
  },
  { key: 'nav.timetable', phone: 2, icon: 'calendar', path: 'timetable', centerOnly: true },
  {
    key: 'nav.teachers',
    icon: 'users',
    path: 'teachers',
    permission: 'centers.teacher.manage',
    centerOnly: true,
  },
  {
    key: 'nav.courses',
    phone: 5,
    icon: 'layers',
    path: 'courses',
    permission: 'content.course.view',
  },
  { key: 'nav.books', icon: 'book', path: 'books', permission: 'content.book.view' },
  { key: 'nav.students', phone: 3, icon: 'users', path: 'students', permission: 'students.view' },
  { key: 'nav.grading', icon: 'exam', path: 'grading', permission: 'assessment.grade' },
  {
    key: 'nav.questions',
    icon: 'homework',
    path: 'questions',
    permission: 'assessment.question.manage',
  },
  { key: 'nav.codes', icon: 'ticket', path: 'codes', permission: 'commerce.code.view' },
  {
    key: 'nav.bundles',
    icon: 'archive',
    path: 'bundles',
    permission: 'commerce.product.manage',
  },
  {
    key: 'nav.coupons',
    icon: 'percent',
    path: 'coupons',
    permission: 'commerce.coupon.manage',
  },
  {
    key: 'nav.receipts',
    phone: 4,
    icon: 'receipt',
    path: 'receipts',
    permission: 'commerce.receipt.view',
  },
  {
    key: 'nav.installments',
    icon: 'wallet',
    path: 'installments',
    permission: 'commerce.receipt.view',
  },
  {
    key: 'nav.gifts',
    icon: 'gift',
    path: 'gifts',
    permission: 'commerce.receipt.view',
  },
  { key: 'nav.help', phone: 6, icon: 'chat', path: 'help', permission: 'support.ticket.view' },
  {
    key: 'nav.complaints',
    icon: 'flag',
    path: 'complaints',
    permission: 'support.complaint.manage',
  },
  { key: 'nav.followup', icon: 'phone', path: 'followup', permission: 'learning.alert.view' },
  { key: 'nav.reports', icon: 'chart', path: 'reports', permission: 'reports.view' },
  { key: 'nav.reviews', icon: 'star', path: 'reviews', permission: 'reviews.reply' },
  {
    key: 'nav.publicPage',
    icon: 'globe',
    path: 'public-page',
    permission: 'workspace.public_page.edit',
  },
  { key: 'nav.team', icon: 'users', path: 'team', permission: 'members.view' },
  { key: 'nav.settings', icon: 'shield', path: 'settings', permission: 'workspace.settings.view' },
  { key: 'nav.library', phone: 2, icon: 'book', path: 'library', base: '/learn' },
  { key: 'nav.results', phone: 3, icon: 'exam', path: 'results', base: '/learn' },
  { key: 'nav.myHelp', phone: 4, icon: 'chat', path: 'help', base: '/learn' },
  { key: 'nav.redeem', icon: 'ticket', path: 'redeem', base: '/learn' },
  { key: 'nav.payments', icon: 'receipt', path: 'payments', base: '/learn' },
  { key: 'nav.invites', icon: 'users', path: 'invites', base: '/learn' },
  { key: 'nav.payments', icon: 'receipt', path: 'payments', base: '/family' },
  { key: 'nav.account', icon: 'user', path: 'account' },
];

/** The Super Admin area (section 10.7); sections are added as their screens are built. */
const ADMIN_NAV: NavItem[] = [
  { key: 'nav.adminHome', phone: 1, icon: 'home', path: '' },
  {
    key: 'nav.adminWorkspaces',
    shortKey: 'nav.adminWorkspacesShort',
    phone: 2,
    icon: 'shield',
    path: 'workspaces',
  },
  { key: 'nav.adminPlans', icon: 'layers', path: 'plans' },
  { key: 'nav.adminTaxonomy', icon: 'book', path: 'taxonomy' },
  { key: 'nav.adminPlatforms', icon: 'globe', path: 'platforms' },
  { key: 'nav.adminDevices', icon: 'phone', path: 'devices' },
  { key: 'nav.adminReviews', phone: 3, icon: 'star', path: 'reviews' },
  { key: 'nav.complaints', phone: 4, icon: 'flag', path: 'complaints' },
  { key: 'nav.adminSafety', icon: 'shield', path: 'safety' },
  { key: 'nav.adminReports', icon: 'chart', path: 'reports' },
  { key: 'nav.adminAudit', icon: 'clock', path: 'audit' },
  { key: 'nav.account', icon: 'user', path: 'account' },
];

/** Shown to a Super Admin everywhere else. */
const ADMIN_LINK: NavItem = { key: 'nav.admin', icon: 'shield', path: '', href: '/admin' };

/**
 * The signed-in layout (round 6): logo, centred pill navigation with a sliding dark indicator,
 * the user's avatar, and a floating dark icon rail with the quick tools. On small screens the
 * rail folds into the header.
 */
@Component({
  selector: 'app-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    Icon,
    Logo,
    TopTools,
    PhoneNav,
    PoweredBy,
    NotificationBell,
    WorkspaceSwitcher,
  ],
  template: `
    <div class="mx-auto flex min-h-screen max-w-[1360px] flex-col gap-5 px-4 pt-5 pb-10 sm:px-6">
      <!-- The top bar keeps the Arabic arrangement in both languages (D73); only its labels change.
           Everything below it follows the language. -->
      <header dir="rtl" class="flex flex-wrap items-center justify-between gap-4">
        <app-logo class="min-w-[150px]" [height]="24" />

        @if (compact()) {
          <!-- Too many sections for a phone: four with their names, the others under "More". -->
          <app-phone-nav [class]="long() ? 'xl:hidden' : 'md:hidden'" [items]="phoneItems()" />
        }
        <!-- A long menu needs a wide screen to stand beside the name; until then it has its own row. -->
        <nav
          [attr.aria-label]="'nav.sections' | transloco"
          class="relative order-last grid w-full bg-card p-1 shadow-card"
          [class]="
            (rows() > 1 ? 'rounded-card ' : 'rounded-full ') +
            (compact()
              ? (long() ? 'max-xl:hidden' : 'max-md:hidden') +
                ' min-[1360px]:order-none min-[1360px]:w-auto'
              : 'md:order-none md:w-auto md:min-w-[320px]')
          "
          [style.grid-template-columns]="'repeat(' + columns() + ', minmax(0, 1fr))'"
        >
          <span
            aria-hidden="true"
            class="absolute top-1 start-1 rounded-full bg-ink transition-transform duration-[360ms] ease-lx"
            [style.width]="'calc((100% - 8px) / ' + columns() + ')'"
            [style.height]="'calc((100% - 8px) / ' + rows() + ')'"
            [style.transform]="indicator()"
          ></span>
          @for (item of items(); track item.key; let i = $index) {
            <a
              [routerLink]="link(item)"
              [attr.aria-current]="i === activeIndex() ? 'page' : null"
              class="relative flex items-center justify-center gap-2 rounded-full max-md:px-1 text-caption whitespace-nowrap no-underline transition-colors duration-150"
              [class]="
                (stacked() ? 'h-9 max-md:h-12 ' : 'h-9 ') +
                (compact() ? 'px-2 ' : 'px-4 ') +
                (i === activeIndex() ? 'font-semibold text-on-ink' : 'text-muted hover:text-fg')
              "
            >
              @if (stacked()) {
                <!-- Five fit a phone with their names under their icons. -->
                <span class="flex min-w-0 flex-col items-center gap-0.5">
                  <app-icon [name]="item.icon" [size]="17" class="md:hidden" />
                  <span class="max-md:text-[10.5px] max-md:leading-tight">{{
                    item.key | transloco
                  }}</span>
                </span>
              } @else {
                {{ item.key | transloco }}
              }
              @if (count(item); as n) {
                <span
                  class="num flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-on-accent"
                  [class]="
                    long()
                      ? 'absolute -top-1.5 end-0'
                      : 'max-md:absolute max-md:-top-0.5 max-md:end-0'
                  "
                  ><span aria-hidden="true">{{ n > 99 ? '99+' : n }}</span
                  ><span class="sr-only">{{ n | lxCount: countKey(item) }}</span></span
                >
              }
            </a>
          }
        </nav>

        <div class="flex min-w-[150px] items-center justify-end gap-2">
          <app-top-tools class="md:hidden" />
          @if (user()) {
            <app-notification-bell class="md:hidden" [allLink]="notificationsLink()" />
          }
          @if (consoleUrl(); as url) {
            <!-- Consoles stay on Lernova; a teacher who signed in here finds the way (M2.5b). -->
            <a
              [href]="url"
              class="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-tag font-medium text-muted no-underline ring-1 ring-line hover:text-fg sm:flex"
            >
              {{ 'platformSite.console' | transloco }}
              <app-icon name="arrow-back" [size]="14" class="ltr:-scale-x-100" />
            </a>
          }
          @if (user(); as u) {
            <!-- The name opens the list of the account's workspaces (M5.2). -->
            <app-workspace-switcher
              [fullName]="u.fullName"
              [subtitle]="inAdmin() ? ('admin.areaName' | transloco) : workspaceName()"
              [accountLink]="link({ key: 'nav.account', icon: 'user', path: 'account' })"
            />
          }
        </div>
      </header>

      <div class="flex flex-1 items-start gap-5">
        <nav
          [attr.aria-label]="'nav.tools' | transloco"
          class="sticky top-5 z-20 hidden w-14 flex-none flex-col items-center gap-1.5 rounded-[28px] bg-rail py-3 md:flex"
        >
          <button
            type="button"
            (click)="language.toggle()"
            [attr.aria-label]="'common.switchLanguage' | transloco"
            [title]="'common.switchLanguage' | transloco"
            class="flex size-10 items-center justify-center rounded-full border-0 bg-transparent text-tag font-semibold text-rail-icon transition-colors duration-150 hover:bg-rail-active hover:text-white"
          >
            {{ language.lang() === 'ar' ? 'EN' : 'AR' }}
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
          @if (user()) {
            <app-notification-bell variant="rail" [allLink]="notificationsLink()" />
          }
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

        <main class="min-w-0 flex-1">
          <router-outlet />
        </main>
      </div>
      @if (platform.brand()) {
        <footer class="pt-4 text-center"><app-powered-by /></footer>
      }
    </div>
  `,
})
export class AppShell {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceContext);
  private readonly admin = inject(AdminAccess);
  private readonly receipts = inject(ReceiptsApi);
  private readonly helpDesk = inject(HelpDeskApi);
  private readonly bookings = inject(BookingsApi);
  private readonly reviews = inject(ReviewsApi);
  private readonly platforms = inject(OwnPlatformApi);
  private readonly complaints = inject(ComplaintsApi);
  private readonly safety = inject(SafetyApi);
  private readonly notifications = inject(NotificationsApi);
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  protected readonly platform = inject(PlatformContext);
  /** On a teacher's platform, Lernova itself for anyone who also teaches or assists. */
  protected readonly consoleUrl = computed(() => {
    const brand = this.platform.brand();
    const roles = this.auth.user()?.roles ?? [];
    return brand && roles.some((r) => r !== 'STUDENT' && r !== 'PARENT') ? brand.mainUrl : null;
  });

  /** Items for this area: workspace items need the console and their permission. */
  /** More sections than fit as words across a phone. */
  protected readonly compact = computed(() => this.items().length > 5);
  /** Too many for a tablet too. */
  protected readonly long = computed(() => this.items().length > 10);
  /** More names than one row can hold are set in two. */
  protected readonly rows = computed(() => (this.items().length > 16 ? 2 : 1));
  protected readonly columns = computed(() => Math.ceil(this.items().length / this.rows()));
  protected readonly stacked = computed(() => this.items().length === 5);
  protected readonly items = computed(() => {
    if (this.inAdmin()) return ADMIN_NAV;
    this.workspace.access();
    const inWorkspace = this.base().startsWith('/w/');
    const items = NAV.filter(
      (item) =>
        (!item.base || item.base === this.base()) &&
        (!item.permission || (inWorkspace && this.workspace.can(item.permission))) &&
        (!item.centerOnly || (inWorkspace && this.workspace.access()?.workspace.type === 'CENTER')),
    );
    // The admin area is on Lernova only.
    return this.admin.isAdmin() && !this.platform.brand()
      ? [...items.slice(0, -1), ADMIN_LINK, items.at(-1)!]
      : items;
  });
  protected readonly inAdmin = computed(() => this.base() === '/admin');

  constructor() {
    // Asked once per account: whether to offer the admin area in the bar.
    void this.admin.load();
    // Reported ratings waiting for the Super Admin (M2.4c).
    effect(() => {
      if (this.inAdmin()) {
        untracked(() => {
          void this.reviews.refreshReports();
          void this.platforms.refreshWaiting();
          void this.complaints.refreshWaiting();
          void this.safety.refreshWaiting();
        });
      }
    });
    // Receipts waiting for an answer (M2.3): asked when a console opens, and again on moving
    // between its pages, at most twice a minute.
    effect(() => {
      this.url();
      const id = this.workspace.id();
      if (!id || !this.base().startsWith('/w/') || !this.workspace.can('commerce.receipt.view')) {
        return;
      }
      untracked(() => {
        if (id !== this.countedFor.id) this.receipts.summary.set(null);
        else if (Date.now() - this.countedFor.at < 30_000) return;
        this.countedFor = { id, at: Date.now() };
        void this.receipts.refreshSummary();
      });
    });
  }
  private countedFor = { id: '', at: 0 };
  /** Help requests waiting (M4.3): asked like the receipts, at most twice a minute. */
  private helpCountedFor = { id: '', at: 0 };
  private readonly helpOnMove = effect(() => {
    this.url();
    const id = this.workspace.id();
    if (!id || !this.base().startsWith('/w/') || !this.workspace.can('support.ticket.view')) return;
    untracked(() => {
      if (id !== this.helpCountedFor.id) this.helpDesk.waiting.set(null);
      else if (Date.now() - this.helpCountedFor.at < 30_000) return;
      this.helpCountedFor = { id, at: Date.now() };
      void this.helpDesk.refreshWaiting();
    });
  });
  /** Booking requests waiting (M5.5d): asked like the receipts, at most twice a minute. */
  private bookingsCountedFor = { id: '', at: 0 };
  private readonly bookingsOnMove = effect(() => {
    this.url();
    const id = this.workspace.id();
    const center = this.workspace.access()?.workspace.type === 'CENTER';
    if (!id || !center || !this.base().startsWith('/w/')) return;
    if (!this.workspace.can('centers.student.register')) return;
    untracked(() => {
      if (id !== this.bookingsCountedFor.id) this.bookings.waiting.set(null);
      else if (Date.now() - this.bookingsCountedFor.at < 30_000) return;
      this.bookingsCountedFor = { id, at: Date.now() };
      void this.bookings.refreshWaiting();
    });
  });
  /** The bell's count is asked again on moving between pages, at most twice a minute. */
  private readonly bellOnMove = effect(() => {
    this.url();
    if (this.user()) untracked(() => void this.notifications.refreshUnread(30_000));
  });
  protected readonly user = this.auth.user;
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
    const index = this.items().findIndex(
      (item) => !item.href && item.path && rest.startsWith(item.path),
    );
    return index === -1 ? 0 : index;
  });

  /** The bar is always right-to-left (D73), so the indicator moves towards the left. */
  protected readonly indicator = computed(() => {
    const column = this.activeIndex() % this.columns();
    const row = Math.floor(this.activeIndex() / this.columns());
    return `translate(${column * -100}%, ${row * 100}%)`;
  });

  /** The number beside a menu item: what waits for an answer there. */
  /** How the number beside a menu item is read out. */
  protected countKey(item: NavItem): string {
    if (item.path === 'platforms') return 'admin.platforms.waitingCount';
    if (item.path === 'help') return 'help.waitingCount';
    if (item.path === 'bookings') return 'bookings.waitingCount';
    if (item.path === 'complaints') return 'complaints.waitingCount';
    if (item.path === 'safety') return 'safety.waitingCount';
    return item.path === 'reviews' ? 'admin.reviews.waitingCount' : 'receipts.waitingCount';
  }

  protected count(item: NavItem): number {
    if (this.inAdmin()) {
      if (item.path === 'platforms') return this.platforms.waiting();
      if (item.path === 'complaints') return this.complaints.waiting();
      if (item.path === 'safety') return this.safety.waiting();
      return item.path === 'reviews' ? this.reviews.openReports() : 0;
    }
    if (item.path === 'help' && item.permission) return this.helpDesk.waiting() ?? 0;
    if (item.path === 'bookings') return this.bookings.waiting() ?? 0;
    return item.path === 'receipts' ? (this.receipts.summary()?.pending ?? 0) : 0;
  }

  /** The same sections for the phone bar, with everything it needs worked out. */
  protected readonly phoneItems = computed<PhoneNavItem[]>(() => {
    return this.items().map((item, i) => {
      const count = this.count(item);
      return {
        key: item.key,
        icon: item.icon,
        phone: item.phone,
        shortKey: item.shortKey,
        link: this.link(item),
        active: i === this.activeIndex(),
        count,
        countKey: this.countKey(item),
      };
    });
  });

  protected link(item: NavItem): string {
    if (item.href) return item.href;
    return item.path ? `${this.base()}/${item.path}` : this.base();
  }

  /** The full notifications list in this area. */
  protected readonly notificationsLink = computed(() => `${this.base()}/notifications`);

  protected async signOut(): Promise<void> {
    await this.auth.logout();
    this.notifications.reset();
    this.workspace.close();
    await this.router.navigate(['/auth/login']);
  }
}
