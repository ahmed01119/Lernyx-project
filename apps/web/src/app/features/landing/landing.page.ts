import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { ProductSketch } from '../../layout/product-sketch';
import { Logo, TopTools } from '../../layout/top-tools';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { announcedFeatures } from './feature-catalogue';

/**
 * Public landing page (M0.6b), rendered at build time for visitors (D48). It says what the
 * platform is and lists only features that are live (D71, D75), newest first.
 * Hydration is skipped: the page is prerendered in Arabic and redrawn in the visitor's language.
 */
@Component({
  selector: 'app-landing-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Logo, TopTools, Button, Icon, ProductSketch],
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
          </div>
        </div>
        <div class="lx-rise rounded-[28px] bg-canvas p-6 sm:p-10" style="--i: 3">
          <app-product-sketch />
        </div>
      </section>

      <!-- Live features, one card each (D75) -->
      <section class="mx-3 rounded-[28px] bg-canvas px-5 py-14 sm:mx-5 sm:px-8">
        <div class="mx-auto flex max-w-[1140px] flex-col gap-8">
          <div class="flex flex-col gap-2">
            <p class="m-0 text-caption font-medium text-accent-text">
              {{ 'landing.features.eyebrow' | transloco }}
            </p>
            <h2 class="m-0 text-title font-semibold">{{ 'landing.features.title' | transloco }}</h2>
            <p class="m-0 text-body text-muted">{{ 'landing.features.body' | transloco }}</p>
          </div>
          <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
            @for (f of features; track f.key; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i + 1"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    class="flex size-10 items-center justify-center rounded-row bg-accent-soft text-accent-text"
                  >
                    <app-icon [name]="f.icon" [size]="19" />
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
                <p class="m-0 flex-1 text-caption leading-[1.8] text-muted">
                  {{ 'landing.items.' + f.key + '.body' | transloco }}
                </p>
                <div class="flex items-center justify-between gap-2 text-tag text-muted">
                  <span class="rounded-full bg-row px-2.5 py-1">{{
                    'landing.audience.' + f.audience | transloco
                  }}</span>
                  <span class="num">{{ language.formatDate(f.shippedOn, dateFormat) }}</span>
                </div>
              </li>
            }
          </ul>
        </div>
      </section>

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
      <span class="num text-tag text-muted" dir="ltr">© 2026 Lernyx</span>
    </footer>
  `,
})
export class LandingPage {
  protected readonly language = inject(LanguageService);
  protected readonly features = announcedFeatures(new Date());
  protected readonly steps = [1, 2, 3];
  protected readonly dateFormat: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  };
}
