import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { CourseAccess, PublicBook, RedeemResult } from '@edu/shared';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BookCover } from '../books/book-cover';
import { LxAccessPipe, LxMoneyPipe, LxOfferPipe } from '../commerce/price-text';
import { LearnApi } from '../learn/learn.api';
import { GiftLink } from '../gifts/gift-link';
import { PayLink } from '../payments/pay-link';
import { RedeemForm } from '../redeem/redeem-form';
import { PageMeta } from './page-meta';
import { pageLink, PublicApi } from './public.api';
import { PublicFrame } from './public-frame';
import { nameIn, whatsappWith } from './public-text';

/**
 * A published book's page, /t/:slug/b/:bookId (M1.6b): cover, what it covers, the free sample
 * pages anyone can read without signing in, the courses it goes with, and asking the teacher on
 * WhatsApp or using a code bought from them (M2.2b). Rendered on the server so a shared link shows the cover.
 */
@Component({
  selector: 'app-public-book-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
    BookCover,
    LxMoneyPipe,
    LxAccessPipe,
    LxOfferPipe,
    LxDatePipe,
    Button,
    RedeemForm,
    PayLink,
    GiftLink,
  ],
  host: { ngSkipHydration: 'true', class: 'block' },
  template: `
    <app-public-frame>
      @if (loading()) {
        <section class="mt-4 rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      } @else if (missing()) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-empty-state
            icon="alert"
            [title]="'publicPages.bookMissing' | transloco"
            [body]="'publicPages.bookMissingBody' | transloco"
          >
            <a [routerLink]="['/t', slug()]" class="text-caption font-medium text-fg">{{
              'publicPages.backToTeacher' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(slug(), bookId())" />
        </section>
      } @else if (book(); as b) {
        <a
          [routerLink]="pageLink(b.teacher)"
          class="mt-2 mb-4 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
            b.teacher.name
          }}</bdi>
        </a>
        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <!-- The book -->
          <section
            class="grid gap-6 rounded-card bg-card p-6 shadow-card sm:grid-cols-[200px_minmax(0,1fr)] sm:p-8"
          >
            <app-book-cover class="mx-auto w-44 sm:w-full" [url]="b.coverUrl" [title]="b.title" />
            <div class="flex min-w-0 flex-col gap-3">
              <span class="flex flex-wrap gap-1.5">
                <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                  name(b.subject)
                }}</span>
                <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                  name(b.grade)
                }}</span>
                @if (b.alsoPrinted) {
                  <span
                    class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
                    >{{ 'publicPages.alsoPrinted' | transloco }}</span
                  >
                }
              </span>
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ b.title }}</bdi>
              </h1>
              @if (b.pageCount) {
                <p class="num m-0 text-caption text-muted">
                  {{ b.pageCount | lxCount: 'books.pageCount' }}
                </p>
              }
              @if (b.edition; as e) {
                <!-- What is new in the edition on show (M9.2) -->
                <div class="flex flex-col gap-0.5 rounded-row bg-row px-3.5 py-3">
                  <strong class="num text-caption font-semibold">
                    {{ 'books.editions.number' | transloco: { number: e.number } }}
                    @if (e.label) {
                      · <bdi>{{ e.label }}</bdi>
                    }
                  </strong>
                  @if (e.changes) {
                    <p class="m-0 text-caption whitespace-pre-line">
                      <bdi>{{ e.changes }}</bdi>
                    </p>
                  }
                </div>
              }
              @if (b.description) {
                <p class="m-0 max-w-3xl text-body whitespace-pre-line">
                  <bdi>{{ b.description }}</bdi>
                </p>
              }
              @if (b.samplePages && !holding()) {
                <div class="mt-2 flex flex-wrap items-center gap-3">
                  <a
                    class="lx-pill-link bg-ink text-on-ink"
                    [routerLink]="['/t', b.teacher.slug, 'b', b.id, 'sample']"
                  >
                    <app-icon name="book" [size]="16" />{{ 'publicPages.readSample' | transloco }}
                  </a>
                  <span class="num text-caption text-muted"
                    >{{ b.samplePages | lxCount: 'publicPages.samplePages' }}
                    {{ 'publicPages.readSampleHint' | transloco }}</span
                  >
                </div>
              }
              @if (b.courses.length) {
                <div class="mt-2 flex flex-col gap-2 border-t border-line pt-4">
                  <h2 class="m-0 text-body font-semibold">
                    {{ 'publicPages.bookCourses' | transloco }}
                  </h2>
                  <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                    @for (c of b.courses; track c.id) {
                      <li>
                        <a
                          [routerLink]="['/t', b.teacher.slug, 'c', c.id]"
                          class="flex items-center gap-2 rounded-row bg-row px-3 py-2.5 text-body text-fg no-underline hover:brightness-95"
                        >
                          <app-icon name="layers" [size]="15" class="text-muted" />
                          <span class="min-w-0 flex-1"
                            ><bdi>{{ c.title }}</bdi></span
                          >
                          <app-icon
                            name="arrow-back"
                            [size]="14"
                            class="text-muted ltr:-scale-x-100"
                          />
                        </a>
                      </li>
                    }
                  </ul>
                </div>
              }
            </div>
          </section>

          <!-- Teacher and how to get it -->
          <aside
            class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card lg:sticky lg:top-6"
          >
            <a
              [routerLink]="pageLink(b.teacher)"
              class="flex items-center gap-3 text-fg no-underline"
            >
              <span
                class="flex size-14 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-heading font-semibold text-muted ring-1 ring-line"
              >
                @if (b.teacher.photoUrl) {
                  <img [src]="b.teacher.photoUrl" alt="" class="size-full object-cover" />
                } @else {
                  {{ b.teacher.name.trim().charAt(0) }}
                }
              </span>
              <span class="flex min-w-0 flex-col">
                <strong class="text-body font-semibold"
                  ><bdi>{{ b.teacher.name }}</bdi></strong
                >
                @if (b.teacher.headline) {
                  <span class="text-caption text-muted"
                    ><bdi>{{ b.teacher.headline }}</bdi></span
                  >
                }
              </span>
            </a>
            @if (holding(); as held) {
              <!-- The signed-in student holds this book (M2.2b). -->
              <div class="flex flex-col gap-2 border-t border-line pt-4">
                <span
                  class="flex items-center gap-1.5 self-start rounded-full bg-positive-soft px-2.5 py-1 text-tag font-medium text-positive"
                >
                  <app-icon name="unlock" [size]="13" />{{ 'publicPages.youHaveBook' | transloco }}
                </span>
                <span class="num text-caption text-muted">
                  @if (held.endsOn) {
                    {{
                      'publicPages.accessUntil' | transloco: { date: (held.endsOn | lxDate: day) }
                    }}
                  } @else {
                    {{ 'pricing.access.FOREVER' | transloco }}
                  }
                </span>
                @if (held.newEdition) {
                  <span class="text-caption">{{ 'publicPages.olderEdition' | transloco }}</span>
                }
                <a appButton variant="ink" [routerLink]="['/t', b.teacher.slug, 'b', b.id, 'read']">
                  <app-icon name="book" [size]="16" />{{ 'reader.read' | transloco }}
                </a>
              </div>
            } @else if (b.price; as price) {
              <div class="flex flex-col gap-0.5 border-t border-line pt-4">
                <strong class="num text-title font-semibold">{{
                  price.pricePiasters | lxMoney
                }}</strong>
                <span class="text-caption text-muted">{{ price.access | lxAccess }}</span>
                @if (b.transfer && price.installments; as offer) {
                  <span class="num text-caption">{{ offer | lxOffer }}</span>
                }
              </div>
            }
            <!-- Paying by transfer, or for more time (M2.3) -->
            <app-pay-link
              [slug]="b.teacher.slug"
              kind="BOOK"
              [targetId]="b.id"
              [price]="b.price"
              [transfer]="b.transfer"
              [held]="holding()"
            />
            <app-gift-link
              [slug]="b.teacher.slug"
              kind="BOOK"
              [targetId]="b.id"
              [price]="b.price"
              [transfer]="b.transfer"
            />
            @if (!holding() || holding()?.newEdition) {
              <!-- A code bought from the teacher (M2.2b) -->
              <div class="flex flex-col gap-3 border-t border-line pt-4">
                @if (redeeming()) {
                  <app-redeem-form (redeemed)="redeemed($event)" />
                } @else {
                  <!-- A link, so it also works on the server's page before the app starts. -->
                  <a
                    appButton
                    [variant]="b.transfer && b.price ? 'outline' : 'accent'"
                    href="/redeem"
                    (click)="openCodeBox($event)"
                  >
                    <app-icon name="ticket" [size]="16" />{{ 'redeem.have' | transloco }}
                  </a>
                }
              </div>
            }
            @if (b.teacher.whatsapp) {
              <div class="flex flex-col gap-2 border-t border-line pt-4">
                <a
                  class="lx-pill-link justify-center bg-ink text-on-ink"
                  [href]="chatLink()"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <app-icon name="chat" [size]="16" />{{ 'publicPages.askBook' | transloco }}
                </a>
                <span class="text-caption text-muted">{{
                  'publicPages.askBookHint' | transloco
                }}</span>
              </div>
            }
          </aside>
        </div>
      }
    </app-public-frame>
  `,
})
export class PublicBookPage {
  private readonly api = inject(PublicApi);
  protected readonly pageLink = pageLink;
  private readonly meta = inject(PageMeta);
  private readonly tasks = inject(PendingTasks);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly auth = inject(AuthService);
  private readonly learn = inject(LearnApi);
  private readonly router = inject(Router);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly bookId = input.required<string>();

  protected readonly book = signal<PublicBook | null>(null);
  /** What the signed-in student holds for this book; fetched in the browser only. */
  protected readonly holding = signal<CourseAccess | null>(null);
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  /** The code box is open. */
  protected readonly redeeming = signal(false);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly chatLink = computed(() => {
    const b = this.book();
    this.language.lang();
    return b?.teacher.whatsapp
      ? whatsappWith(
          b.teacher.whatsapp,
          this.transloco.translate('publicPages.bookHello', { title: b.title }),
        )
      : '';
  });

  constructor() {
    effect(() => {
      const [slug, id] = [this.slug(), this.bookId()];
      untracked(() => this.load(slug, id));
    });
    // Signed in: ask what the student holds. Not on the server, which renders for everyone.
    effect(() => {
      const book = this.book();
      if (!book || this.auth.status() !== 'authenticated') {
        this.holding.set(null);
        return;
      }
      untracked(() => void this.loadHolding(book.teacher.slug, book.id));
    });
  }

  protected name(n: { ar: string; en: string }): string {
    return nameIn(n, this.language.lang());
  }

  private async loadHolding(slug: string, bookId: string): Promise<void> {
    try {
      this.holding.set(await this.learn.bookAccess(slug, bookId));
    } catch {
      // Not knowing only means the page shows the book as for anyone.
      this.holding.set(null);
    }
  }

  protected openCodeBox(event: Event): void {
    event.preventDefault();
    this.redeeming.set(true);
  }

  /** A code may be for something else: then the page of what it opened is shown. */
  protected redeemed({ target, teacher }: RedeemResult): void {
    this.redeeming.set(false);
    if (target.kind === 'BOOK' && target.id === this.bookId()) {
      void this.loadHolding(teacher.slug, target.id);
    } else if (target.kind === 'BUNDLE') {
      // A gift may open several things at once (M8.4).
      void this.router.navigate(['/learn/library']);
    } else {
      const part = target.kind === 'COURSE' ? 'c' : 'b';
      void this.router.navigate(['/t', teacher.slug, part, target.id]);
    }
  }

  protected load(slug: string, id: string): void {
    // The server waits for this before sending the page.
    this.tasks.run(async () => {
      this.loading.set(true);
      this.missing.set(false);
      this.loadError.set(null);
      try {
        const b = await this.api.book(slug, id);
        this.book.set(b);
        this.meta.set({
          title: `${b.title} · ${b.teacher.name}`,
          description: b.description ?? `${this.name(b.subject)} · ${this.name(b.grade)}`,
          image: b.coverUrl ?? b.teacher.photoUrl,
        });
      } catch (e) {
        const error = toApiError(e);
        // A bad address part (400) is as missing as an unknown book.
        if (error.status === 404 || error.status === 400) {
          this.missing.set(true);
          this.meta.notFound(this.transloco.translate('publicPages.bookMissing'));
        } else {
          this.loadError.set(error.messageKey);
        }
      } finally {
        this.loading.set(false);
      }
    });
  }
}
