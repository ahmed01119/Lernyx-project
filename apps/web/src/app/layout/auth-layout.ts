import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../core/i18n/language.service';
import { Icon } from '../shared/ui/icon';
import { PlatformContext } from '../core/platform/platform-context';
import { PoweredBy } from './powered-by';
import { ProductSketch } from './product-sketch';
import { Logo, TopTools } from './top-tools';

const LINES = 3;

/**
 * Sign-in, sign-up and code pages. The form sits on the page without a card and fits the screen
 * height; on wide screens a panel beside it (light or dark with the theme) says what the platform
 * does, with a small moving illustration (abstract shapes only: no invented figures, D71). Motion
 * stops under prefers-reduced-motion.
 */
@Component({
  selector: 'app-auth-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Logo, TopTools, TranslocoPipe, Icon, ProductSketch, PoweredBy],
  template: `
    <div class="flex min-h-dvh flex-col bg-card">
      <!-- The top bar keeps the Arabic arrangement in both languages (D73): logo on the right,
           tools on the left. Below it, form and panel follow the language. -->
      <header
        dir="rtl"
        class="flex h-11 flex-none items-center justify-between gap-4 px-5 mt-3 sm:px-8"
      >
        <app-logo />
        <app-top-tools />
      </header>

      <div
        [attr.dir]="language.dir()"
        class="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
      >
        <main class="flex flex-1 flex-col justify-center px-5 py-4 sm:px-8">
          <div class="lx-auth-card lx-rise mx-auto w-full max-w-[400px]">
            <router-outlet />
          </div>
          @if (platform.brand()) {
            <p class="m-0 mt-8 text-center"><app-powered-by /></p>
          }
        </main>

        <div class="hidden p-3 pt-2 lg:block">
          <aside
            [attr.dir]="language.dir()"
            class="sticky top-3 flex h-[calc(100dvh-5rem)] flex-col justify-between gap-6 overflow-hidden rounded-[28px] bg-canvas p-8 xl:p-10"
            aria-hidden="true"
          >
            <!-- Soft moving shapes behind the panel content. -->
            <span
              class="pointer-events-none absolute -top-24 end-[-5rem] size-72 rounded-full bg-accent opacity-[0.08] blur-3xl dark:opacity-[0.04] animate-[lx-float_9s_ease-in-out_infinite]"
            ></span>

            <div class="relative flex flex-col gap-4">
              <span
                class="lx-rise flex w-fit items-center gap-2 rounded-full bg-card px-3 py-1.5 text-tag shadow-card dark:bg-row"
                style="--i: 1"
              >
                <span class="size-1.5 rounded-full bg-accent"></span>
                @if (platform.brand(); as b) {
                  <bdi>{{ b.name }}</bdi>
                } @else {
                  {{ 'auth.panel.badge' | transloco }}
                }
              </span>
              <h2
                class="lx-rise m-0 max-w-[460px] text-[clamp(28px,3.2vw,40px)] leading-[1.25] font-semibold"
                style="--i: 2"
              >
                {{ panel() + '.titleStart' | transloco }}
                <span class="relative inline-block whitespace-nowrap">
                  <span
                    class="absolute inset-x-[-4px] bottom-[6px] h-[0.42em] origin-left rounded-[4px] bg-accent opacity-90 animate-[lx-mark_700ms_var(--ease-lx)_600ms_both] rtl:origin-right"
                  ></span>
                  <span class="relative">{{ panel() + '.titleMark' | transloco }}</span>
                </span>
              </h2>
              <!-- What the platform does, one line at a time. -->
              <div
                class="lx-rise relative h-7 overflow-hidden text-heading text-muted"
                style="--i: 3"
              >
                @for (n of lines; track n) {
                  <span
                    class="absolute inset-x-0 flex items-center gap-2"
                    [class]="n !== line() ? 'opacity-0' : moving ? swap : ''"
                  >
                    <app-icon name="check" [size]="16" [stroke]="2.2" class="text-accent" />
                    {{ panel() + '.line' + n | transloco }}
                  </span>
                }
              </div>
            </div>

            <app-product-sketch class="relative w-full max-w-[520px] self-center" />
          </aside>
        </div>
      </div>
    </div>
  `,
})
export class AuthLayout {
  protected readonly language = inject(LanguageService);
  protected readonly platform = inject(PlatformContext);
  /** On a teacher's platform the panel speaks to its students (M2.5b). */
  protected readonly panel = computed(() =>
    this.platform.brand() ? 'auth.platformPanel' : 'auth.panel',
  );
  protected readonly lines = Array.from({ length: LINES }, (_, i) => i + 1);
  protected readonly line = signal(1);
  protected readonly moving: boolean;
  protected readonly swap = 'animate-[lx-swap_3.2s_var(--ease-lx)_both]';

  constructor() {
    const browser = isPlatformBrowser(inject(PLATFORM_ID));
    this.moving = browser && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!this.moving) return;
    const timer = setInterval(() => this.line.set((this.line() % LINES) + 1), 3200);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
