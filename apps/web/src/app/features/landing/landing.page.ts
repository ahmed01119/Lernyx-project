import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { ProductSketch } from '../../layout/product-sketch';
import { LegalLinks } from '../legal/legal-links';
import { Logo, TopTools } from '../../layout/top-tools';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { announcedFeatures, SPOTLIGHT_POINTS, type SpotlightLook } from './feature-catalogue';
import { Reveal } from './reveal';
import { SpotlightVisual } from './spotlight-visual';

interface Look {
  card: string;
  icon: string;
  muted: string;
  chip: string;
}

/** The sliding row's card looks, taken in turn so neighbours never look alike. */
const ROW_LOOKS: readonly Look[] = [
  { card: 'bg-card', icon: 'bg-accent-soft text-accent-text', muted: 'text-muted', chip: 'bg-row' },
  {
    card: 'bg-ink text-on-ink',
    icon: 'bg-accent text-on-accent',
    muted: 'text-on-ink/70',
    chip: 'bg-on-ink/10',
  },
  {
    card: 'bg-accent-soft',
    icon: 'bg-card text-accent-text',
    muted: 'text-fg/70',
    chip: 'bg-card/70',
  },
  {
    card: 'bg-canvas ring-1 ring-line',
    icon: 'bg-ink text-on-ink',
    muted: 'text-muted',
    chip: 'bg-card',
  },
];

/** Each main feature's section look. */
const THEMES: Record<SpotlightLook, Look & { section: string }> = {
  // Dark in both themes: it frames a video.
  player: {
    section: 'bg-[#1d1f1f] text-white ring-1 ring-white/5',
    card: '',
    icon: 'bg-accent text-white',
    muted: 'text-white/70',
    chip: 'bg-white/10',
  },
  page: {
    section: 'bg-canvas',
    card: '',
    icon: 'bg-ink text-on-ink',
    muted: 'text-muted',
    chip: 'bg-card',
  },
  roster: {
    section: 'bg-accent-soft',
    card: '',
    icon: 'bg-accent text-on-accent',
    muted: 'text-fg/70',
    chip: 'bg-card/70',
  },
  shelf: {
    section: 'bg-card ring-1 ring-line',
    card: '',
    icon: 'bg-accent-soft text-accent-text',
    muted: 'text-muted',
    chip: 'bg-row',
  },
  // The rest keep to the palette (canvas, card, ink, accent), like the other sections.
  // Dark in both themes, like the player: a prepaid card on the table.
  card: {
    section: 'bg-[#1d1f1f] text-white ring-1 ring-white/5',
    card: '',
    icon: 'bg-accent text-white',
    muted: 'text-white/70',
    chip: 'bg-white/10',
  },
  slip: {
    section: 'bg-canvas',
    card: '',
    icon: 'bg-ink text-on-ink',
    muted: 'text-muted',
    chip: 'bg-card',
  },
  stars: {
    section: 'bg-accent-soft',
    card: '',
    icon: 'bg-accent text-on-accent',
    muted: 'text-fg/70',
    chip: 'bg-card/70',
  },
  leaf: {
    section: 'bg-card ring-1 ring-line',
    card: '',
    icon: 'bg-accent-soft text-accent-text',
    muted: 'text-muted',
    chip: 'bg-row',
  },
  skins: {
    section: 'bg-canvas',
    card: '',
    icon: 'bg-ink text-on-ink',
    muted: 'text-muted',
    chip: 'bg-card',
  },
  // Dark in both themes, like the player: an answer sheet filled in with the red pen.
  sheet: {
    section: 'bg-[#1d1f1f] text-white ring-1 ring-white/5',
    card: '',
    icon: 'bg-accent text-white',
    muted: 'text-white/70',
    chip: 'bg-white/10',
  },
};

/**
 * Public landing page (M0.6b), rendered at build time for visitors (D48). It says what the
 * platform is and lists only features that are live (D71, D75), newest first: main features in
 * sections of their own, each with its own look, and the rest in a row that slides sideways.
 * Hydration is skipped: the page is prerendered in Arabic and redrawn in the visitor's language.
 */
@Component({
  selector: 'app-landing-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LegalLinks,
    RouterLink,
    TranslocoPipe,
    Logo,
    TopTools,
    Button,
    Icon,
    ProductSketch,
    Reveal,
    SpotlightVisual,
  ],
  host: { ngSkipHydration: 'true', class: 'block min-h-dvh bg-card' },
  template: `
    <!-- Top bar keeps the Arabic arrangement in both languages (D73). -->
    <header
      dir="rtl"
      class="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-5 sm:px-8"
    >
      <a routerLink="/" class="flex items-center">
        <app-logo [height]="26" />
      </a>
      <div class="flex items-center gap-1 sm:gap-2">
        <app-top-tools />
        <span class="hidden sm:block">
          <a appButton variant="ghost" size="sm" routerLink="/explore" class="whitespace-nowrap">
            {{ 'explore.nav' | transloco }}
          </a>
        </span>
        <span class="hidden sm:block">
          <a appButton variant="ghost" size="sm" routerLink="/auth/login" class="whitespace-nowrap">
            {{ 'landing.nav.login' | transloco }}
          </a>
        </span>
        <a
          appButton
          variant="accent"
          size="sm"
          routerLink="/auth/register"
          class="whitespace-nowrap"
        >
          {{ 'landing.nav.register' | transloco }}
        </a>
      </div>
    </header>

    <main [attr.dir]="language.dir()">
      <!-- What the platform is -->
      <section
        class="mx-auto grid max-w-[1200px] items-center gap-10 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:pt-14"
      >
        <div class="flex flex-col items-start gap-5">
          <span
            class="lx-rise flex items-center gap-2 rounded-full bg-row px-3 py-1.5 text-tag"
            style="--i: 1"
          >
            <span class="size-1.5 rounded-full bg-accent"></span>
            {{ 'auth.panel.badge' | transloco }}
          </span>
          <h1
            class="lx-rise m-0 max-w-[560px] text-[clamp(34px,5vw,54px)] leading-[1.2] font-semibold"
            style="--i: 2"
          >
            {{ 'auth.panel.titleStart' | transloco }}
            <span class="relative inline-block whitespace-nowrap">
              <span
                class="absolute inset-x-[-4px] bottom-[0.12em] h-[0.4em] origin-left rounded-[4px] bg-accent opacity-90 animate-[lx-mark_700ms_var(--ease-lx)_600ms_both] rtl:origin-right"
              ></span>
              <span class="relative">{{ 'auth.panel.titleMark' | transloco }}</span>
            </span>
          </h1>
          <p class="lx-rise m-0 max-w-[520px] text-heading leading-[1.8] text-muted" style="--i: 3">
            {{ 'landing.hero.body' | transloco }}
          </p>
          <div class="lx-rise flex flex-wrap gap-2.5" style="--i: 4">
            <a appButton variant="accent" routerLink="/auth/register">
              {{ 'landing.hero.student' | transloco }}
            </a>
            <a
              appButton
              variant="outline"
              routerLink="/auth/register"
              [queryParams]="{ type: 'teacher' }"
            >
              {{ 'landing.hero.teacher' | transloco }}
            </a>
            <a appButton variant="ghost" routerLink="/explore">
              <app-icon name="search" [size]="16" />{{ 'landing.hero.explore' | transloco }}
            </a>
          </div>
        </div>
        <div class="lx-rise rounded-[28px] bg-canvas p-6 sm:p-10" style="--i: 3">
          <app-product-sketch />
        </div>
      </section>

      <!-- Live features (D75): main ones in sections of their own, the rest in a sliding row. -->
      <section class="mx-auto flex max-w-[1140px] flex-col gap-2 px-5 pt-6 pb-8 sm:px-8" appReveal>
        <p class="m-0 text-caption font-medium text-accent-text">
          {{ 'landing.features.eyebrow' | transloco }}
        </p>
        <h2 class="m-0 text-[clamp(26px,3.4vw,38px)] leading-[1.25] font-semibold">
          {{ 'landing.features.title' | transloco }}
        </h2>
        <p class="m-0 text-body text-muted">{{ 'landing.features.body' | transloco }}</p>
      </section>

      <div class="flex flex-col gap-5 px-3 sm:px-5">
        @for (f of spotlights; track f.key; let odd = $odd) {
          <section
            appReveal
            class="group relative overflow-hidden rounded-[32px] px-6 py-12 sm:px-12 lg:py-16"
            [class]="theme[f.spotlight!].section"
          >
            @if (f.spotlight === 'player') {
              <span
                class="pointer-events-none absolute -top-24 size-72 rounded-full bg-accent/25 blur-3xl"
                [class]="odd ? 'start-[-4rem]' : 'end-[-4rem]'"
              ></span>
            }
            <div
              class="relative mx-auto grid max-w-[1080px] items-center gap-12 lg:grid-cols-2 lg:gap-16"
            >
              <div class="flex flex-col items-start gap-4" [class]="odd ? 'lg:order-last' : ''">
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class="flex size-11 items-center justify-center rounded-[14px] transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110"
                    [class]="theme[f.spotlight!].icon"
                  >
                    <app-icon [name]="f.icon" [size]="21" />
                  </span>
                  <span
                    class="rounded-full px-3 py-1 text-tag"
                    [class]="theme[f.spotlight!].chip"
                    >{{ 'landing.audience.' + f.audience | transloco }}</span
                  >
                  @if (f.isNew) {
                    <span
                      class="rounded-full bg-accent px-2.5 py-0.5 text-tag font-semibold text-on-accent"
                      >{{ 'landing.features.new' | transloco }}</span
                    >
                  }
                </div>
                <h3 class="m-0 text-[clamp(24px,3vw,34px)] leading-[1.3] font-semibold">
                  {{ 'landing.items.' + f.key + '.title' | transloco }}
                </h3>
                <p class="m-0 text-body leading-[1.9]" [class]="theme[f.spotlight!].muted">
                  {{ 'landing.items.' + f.key + '.body' | transloco }}
                </p>
                <ul class="m-0 flex list-none flex-col gap-2.5 p-0">
                  @for (n of points; track n) {
                    <li class="flex items-start gap-2.5 text-body">
                      <span
                        class="mt-0.5 flex size-5 flex-none items-center justify-center rounded-full bg-accent text-on-accent"
                      >
                        <app-icon name="check" [size]="12" />
                      </span>
                      {{ 'landing.items.' + f.key + '.points.' + n | transloco }}
                    </li>
                  }
                </ul>
                <a
                  appButton
                  class="mt-2"
                  [variant]="
                    f.spotlight === 'player' || f.spotlight === 'stars' || f.spotlight === 'sheet'
                      ? 'accent'
                      : 'ink'
                  "
                  routerLink="/auth/register"
                  [queryParams]="f.audience === 'teacher' ? { type: 'teacher' } : null"
                >
                  {{ 'landing.more.cta' | transloco }}
                </a>
              </div>
              <app-spotlight-visual [look]="f.spotlight!" class="py-4" />
            </div>
          </section>
        }
      </div>

      @if (others.length) {
        <section class="mt-5 py-14" appReveal>
          <div
            class="mx-auto flex max-w-[1140px] flex-wrap items-end justify-between gap-4 px-5 sm:px-8"
          >
            <div class="flex flex-col gap-2">
              <p class="m-0 text-caption font-medium text-accent-text">
                {{ 'landing.more.eyebrow' | transloco }}
              </p>
              <h2 class="m-0 text-title font-semibold">{{ 'landing.more.title' | transloco }}</h2>
              <p class="m-0 text-body text-muted">{{ 'landing.more.body' | transloco }}</p>
            </div>
            <div class="hidden gap-2 sm:flex">
              <button
                type="button"
                class="flex size-11 items-center justify-center rounded-full bg-row transition hover:bg-ink hover:text-on-ink"
                [attr.aria-label]="'landing.more.prev' | transloco"
                (click)="slide(row, -1)"
              >
                <app-icon name="arrow-back" [size]="18" class="rtl:rotate-180" />
              </button>
              <button
                type="button"
                class="flex size-11 items-center justify-center rounded-full bg-ink text-on-ink transition hover:bg-accent hover:text-on-accent"
                [attr.aria-label]="'landing.more.next' | transloco"
                (click)="slide(row, 1)"
              >
                <app-icon name="arrow-back" [size]="18" class="rotate-180 rtl:rotate-0" />
              </button>
            </div>
          </div>
          <ul
            #row
            class="lx-no-scrollbar m-0 flex list-none snap-x snap-mandatory scroll-px-5 gap-4 overflow-x-auto px-5 pt-6 pb-10 sm:scroll-px-8 sm:px-8 lg:px-[max(2rem,calc((100%-1076px)/2))]"
          >
            @for (f of others; track f.key; let i = $index) {
              <li
                class="w-[272px] flex-none snap-start animate-[lx-float_7s_ease-in-out_infinite]"
                [style.animation-delay.ms]="i * -900"
              >
                <article
                  class="flex h-full min-h-[270px] flex-col gap-3 rounded-[24px] p-5 shadow-card transition duration-300 ease-out hover:-translate-y-3 hover:rotate-[-1.2deg] hover:shadow-[0_24px_48px_rgba(0,0,0,0.16)]"
                  [class]="look(i).card"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span
                      class="flex size-11 items-center justify-center rounded-[14px]"
                      [class]="look(i).icon"
                    >
                      <app-icon [name]="f.icon" [size]="20" />
                    </span>
                    @if (f.isNew) {
                      <span
                        class="rounded-full bg-accent px-2.5 py-0.5 text-tag font-semibold text-on-accent"
                        >{{ 'landing.features.new' | transloco }}</span
                      >
                    }
                  </div>
                  <h3 class="m-0 text-heading font-semibold">
                    {{ 'landing.items.' + f.key + '.title' | transloco }}
                  </h3>
                  <p class="m-0 flex-1 text-caption leading-[1.8]" [class]="look(i).muted">
                    {{ 'landing.items.' + f.key + '.body' | transloco }}
                  </p>
                  <div
                    class="flex items-center justify-between gap-2 text-tag"
                    [class]="look(i).muted"
                  >
                    <span class="rounded-full px-2.5 py-1" [class]="look(i).chip">{{
                      'landing.audience.' + f.audience | transloco
                    }}</span>
                    <span class="num">{{ language.formatDate(f.shippedOn, dateFormat) }}</span>
                  </div>
                </article>
              </li>
            }
          </ul>
        </section>
      }

      <!-- How to start: the real sign-up flow -->
      <section class="mx-auto flex max-w-[1140px] flex-col gap-8 px-5 py-16 sm:px-8">
        <h2 class="m-0 text-title font-semibold">{{ 'landing.steps.title' | transloco }}</h2>
        <ol class="m-0 grid list-none gap-6 p-0 md:grid-cols-3">
          @for (n of steps; track n) {
            <li class="flex gap-4">
              <span
                class="num flex size-10 flex-none items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
                >{{ n }}</span
              >
              <div class="flex flex-col gap-1">
                <h3 class="m-0 text-heading font-semibold">
                  {{ 'landing.steps.' + n + '.title' | transloco }}
                </h3>
                <p class="m-0 text-caption leading-[1.8] text-muted">
                  {{ 'landing.steps.' + n + '.body' | transloco }}
                </p>
              </div>
            </li>
          }
        </ol>
      </section>
    </main>

    <footer
      dir="rtl"
      class="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 border-t border-line px-5 py-6 sm:px-8"
    >
      <app-logo [height]="20" />
      <a
        routerLink="/delete-account"
        class="text-tag text-muted no-underline hover:text-fg hover:underline"
        >{{ 'deleteAccount.title' | transloco }}</a
      >
      <app-legal-links />
      <span class="num text-tag text-muted" dir="ltr">© 2026 Lernova</span>
    </footer>
  `,
})
export class LandingPage {
  protected readonly language = inject(LanguageService);
  private readonly features = announcedFeatures(new Date());
  /** Main features, each in a section of its own (newest first). */
  protected readonly spotlights = this.features.filter((f) => f.spotlight);
  /** The rest, in the sliding row. */
  protected readonly others = this.features.filter((f) => !f.spotlight);
  protected readonly points = SPOTLIGHT_POINTS;
  protected readonly theme = THEMES;
  protected readonly steps = [1, 2, 3];
  protected readonly dateFormat: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  };

  protected look(i: number): Look {
    return ROW_LOOKS[i % ROW_LOOKS.length];
  }

  /** Moves the row by about one card towards its end (1) or start (-1), in either direction. */
  protected slide(row: HTMLElement, step: 1 | -1): void {
    const towardsEnd = this.language.dir() === 'rtl' ? -1 : 1;
    row.scrollBy({ left: step * towardsEnd * 288, behavior: 'smooth' });
  }
}
