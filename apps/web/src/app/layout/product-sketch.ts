import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Small moving illustration of the product: a lesson video, a quiz, progress. Abstract shapes only,
 * no invented figures (D71). Used beside the auth forms and on the landing page; colours follow
 * light/dark, motion stops under prefers-reduced-motion.
 */
@Component({
  selector: 'app-product-sketch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', class: 'block' },
  template: `
    <!-- Abstract product shapes: a lesson, a quiz, progress. -->
    <div class="relative h-[230px] w-full">
      <div
        class="absolute start-0 top-6 w-[58%] rounded-[18px] bg-card p-4 shadow-card dark:bg-row animate-[lx-float_6s_ease-in-out_infinite]"
      >
        <div class="flex aspect-video items-center justify-center rounded-[12px] bg-fg/[0.06]">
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
        <span class="mt-3 block h-2 w-3/4 rounded-full bg-fg/15"></span>
        <span class="mt-2 block h-1.5 overflow-hidden rounded-full bg-fg/10">
          <span
            class="block h-full w-full origin-left rounded-full bg-accent animate-[lx-fill_3.5s_var(--ease-lx)_infinite_alternate] rtl:origin-right"
          ></span>
        </span>
      </div>

      <div
        class="absolute end-0 top-0 w-[44%] rounded-[18px] bg-card p-4 shadow-card dark:bg-row animate-[lx-float_7s_ease-in-out_infinite_0.8s]"
      >
        <span class="block h-2 w-2/3 rounded-full bg-fg/20"></span>
        <div class="mt-3 flex flex-col gap-2">
          @for (row of [0, 1, 2]; track row) {
            <span
              class="flex items-center gap-2 rounded-[10px] px-2 py-1.5"
              [class]="row === 1 ? 'bg-fg/[0.09]' : 'bg-fg/[0.04]'"
            >
              <span
                class="flex size-4 items-center justify-center rounded-full"
                [class]="row === 1 ? 'bg-positive' : 'border border-fg/25'"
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
                    class="text-card dark:text-row"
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
                class="block h-1.5 rounded-full bg-fg/15"
                [style.width]="['60%', '75%', '50%'][row]"
              ></span>
            </span>
          }
        </div>
      </div>

      <div
        class="absolute end-0 bottom-0 flex w-[39%] items-center gap-4 rounded-[18px] bg-card p-4 shadow-card dark:bg-row animate-[lx-float_8s_ease-in-out_infinite_1.6s]"
      >
        <svg width="56" height="56" viewBox="0 0 56 56" class="flex-none -rotate-90">
          <circle cx="28" cy="28" r="22" fill="none" stroke="var(--lx-track)" stroke-width="6" />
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
          <span class="block h-2 w-4/5 rounded-full bg-fg/20"></span>
          <span class="block h-1.5 w-1/2 rounded-full bg-fg/10"></span>
        </span>
      </div>
    </div>
  `,
})
export class ProductSketch {}
