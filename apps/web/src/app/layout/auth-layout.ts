import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../shared/ui/icon';
import { Logo, TopTools } from './top-tools';

const LINES = 3;

/**
 * Sign-in, sign-up and code pages. The form card sits on the canvas; on wide screens a dark panel
 * beside it says what the platform does, with a small moving illustration (abstract shapes only:
 * no invented figures, D71). Motion stops under prefers-reduced-motion.
 */
@Component({
  selector: 'app-auth-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, Logo, TopTools, TranslocoPipe, Icon],
  template: `
    <div class="relative flex min-h-screen flex-col overflow-hidden px-5 py-5 sm:px-6">
      <!-- Soft moving shapes on the canvas. -->
      <div aria-hidden="true" class="pointer-events-none absolute inset-0 -z-0">
        <span
          class="absolute -top-24 start-[-6rem] size-72 rounded-full bg-accent opacity-[0.07] blur-3xl animate-[lx-float_9s_ease-in-out_infinite]"
        ></span>
        <span
          class="absolute bottom-[-7rem] end-[30%] size-80 rounded-full bg-ink opacity-[0.05] blur-3xl animate-[lx-float_11s_ease-in-out_infinite_1.5s]"
        ></span>
      </div>

      <header class="relative flex items-center justify-between gap-4">
        <app-logo />
        <app-top-tools />
      </header>

      <main
        class="relative mx-auto grid w-full max-w-[1120px] flex-1 items-center gap-8 py-8 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-12"
      >
        <div
          class="lx-auth-card lx-rise w-full max-w-[440px] justify-self-center rounded-card bg-card p-6 shadow-card sm:p-8 lg:justify-self-stretch"
        >
          <router-outlet />
        </div>

        <aside
          class="relative hidden min-h-[580px] flex-col justify-between overflow-hidden rounded-[28px] bg-rail p-10 text-white lg:flex"
          aria-hidden="true"
        >
          <div class="flex flex-col gap-5">
            <span
              class="lx-rise flex w-fit items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-tag"
              style="--i: 1"
            >
              <span class="size-1.5 rounded-full bg-accent"></span>
              {{ 'auth.panel.badge' | transloco }}
            </span>
            <h2
              class="lx-rise m-0 max-w-[460px] text-[40px] leading-[1.25] font-semibold"
              style="--i: 2"
            >
              {{ 'auth.panel.titleStart' | transloco }}
              <span class="relative inline-block whitespace-nowrap">
                <span
                  class="absolute inset-x-[-4px] bottom-[6px] h-[0.42em] origin-left rounded-[4px] bg-accent animate-[lx-mark_700ms_var(--ease-lx)_600ms_both] rtl:origin-right"
                ></span>
                <span class="relative">{{ 'auth.panel.titleMark' | transloco }}</span>
              </span>
            </h2>
            <!-- What the platform does, one line at a time. -->
            <div
              class="lx-rise relative h-7 overflow-hidden text-heading text-white/75"
              style="--i: 3"
            >
              @for (n of lines; track n) {
                <span
                  class="absolute inset-x-0 flex items-center gap-2"
                  [class]="n !== line() ? 'opacity-0' : moving ? swap : ''"
                >
                  <app-icon name="check" [size]="16" [stroke]="2.2" class="text-accent" />
                  {{ 'auth.panel.line' + n | transloco }}
                </span>
              }
            </div>
          </div>

          <!-- Abstract product shapes: a lesson, a quiz, progress. -->
          <div class="relative mt-10 h-[250px]">
            <div
              class="absolute start-0 top-6 w-[58%] rounded-[18px] bg-white/[0.07] p-4 backdrop-blur-sm animate-[lx-float_6s_ease-in-out_infinite]"
            >
              <div
                class="flex aspect-video items-center justify-center rounded-[12px] bg-white/[0.06]"
              >
                <span
                  class="flex size-11 items-center justify-center rounded-full bg-accent text-white shadow-[0_8px_20px_rgba(229,56,59,0.35)]"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    class="translate-x-px"
                  >
                    <path d="M7 4.5v15l13-7.5z" />
                  </svg>
                </span>
              </div>
              <span class="mt-3 block h-2 w-3/4 rounded-full bg-white/20"></span>
              <span class="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/10">
                <span
                  class="block h-full w-full origin-left rounded-full bg-accent animate-[lx-fill_3.5s_var(--ease-lx)_infinite_alternate] rtl:origin-right"
                ></span>
              </span>
            </div>

            <div
              class="absolute end-0 top-0 w-[44%] rounded-[18px] bg-white/[0.09] p-4 animate-[lx-float_7s_ease-in-out_infinite_0.8s]"
            >
              <span class="block h-2 w-2/3 rounded-full bg-white/25"></span>
              <div class="mt-3 flex flex-col gap-2">
                @for (row of [0, 1, 2]; track row) {
                  <span
                    class="flex items-center gap-2 rounded-[10px] px-2 py-1.5"
                    [class]="row === 1 ? 'bg-white/15' : 'bg-white/[0.05]'"
                  >
                    <span
                      class="flex size-4 items-center justify-center rounded-full"
                      [class]="row === 1 ? 'bg-positive' : 'border border-white/25'"
                    >
                      @if (row === 1) {
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="3.5"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          class="text-rail"
                        >
                          <path
                            d="M5 12l5 5L20 7"
                            pathLength="1"
                            stroke-dasharray="1"
                            class="animate-[lx-draw_600ms_var(--ease-lx)_1.2s_both]"
                          />
                        </svg>
                      }
                    </span>
                    <span
                      class="block h-1.5 rounded-full bg-white/20"
                      [style.width]="['60%', '75%', '50%'][row]"
                    ></span>
                  </span>
                }
              </div>
            </div>

            <div
              class="absolute end-0 bottom-0 flex w-[39%] items-center gap-4 rounded-[18px] bg-white/[0.07] p-4 animate-[lx-float_8s_ease-in-out_infinite_1.6s]"
            >
              <svg width="56" height="56" viewBox="0 0 56 56" class="flex-none -rotate-90">
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="rgba(255,255,255,0.12)"
                  stroke-width="6"
                />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="var(--lx-accent)"
                  stroke-width="6"
                  stroke-linecap="round"
                  pathLength="1"
                  stroke-dasharray="0.72 1"
                  class="animate-[lx-draw_1.4s_var(--ease-lx)_0.9s_both]"
                />
              </svg>
              <span class="flex flex-1 flex-col gap-2">
                <span class="block h-2 w-4/5 rounded-full bg-white/25"></span>
                <span class="block h-1.5 w-1/2 rounded-full bg-white/15"></span>
              </span>
            </div>
          </div>
        </aside>
      </main>
    </div>
  `,
})
export class AuthLayout {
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
