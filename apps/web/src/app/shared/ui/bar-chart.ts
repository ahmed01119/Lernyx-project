import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { ReportBucket, ReportPoint } from '@edu/shared';
import { LanguageService } from '../../core/i18n/language.service';

/**
 * The scale's top: four equal steps of 1, 2, 2.5 or 5 times a power of ten, reaching the largest
 * value. Whole values (counts) get whole steps, so no guide line reads 1.5 students.
 */
export function scaleTop(max: number, whole = true): number {
  if (max <= 0) return whole ? 4 : 1;
  const want = max / 4;
  const power = 10 ** Math.floor(Math.log10(want));
  for (const m of [1, 2, 2.5, 5, 10]) {
    const step = m * power;
    if (step >= want && (!whole || Number.isInteger(step))) return step * 4;
  }
  return 40 * power;
}

/**
 * Bars over time (M4.5a): one series, a day or a month each. Thin rounded bars on faint guide
 * lines; the hovered or focused bar turns to the accent with its value above it. Arrow keys move
 * between bars; a hidden table gives screen readers every value. Time runs left to right in both
 * languages, like the numbers on it.
 */
@Component({
  selector: 'app-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <figure class="m-0 flex flex-col gap-2" dir="ltr">
      <div class="pt-7" [class]="compact() ? 'h-36' : 'h-52'">
        <div class="relative h-full">
          <!-- Guide lines and their values -->
          @for (t of ticks(); track t.at) {
            <div
              class="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 items-center gap-2"
              [style.top.%]="(1 - t.at) * 100"
            >
              <span class="num w-10 flex-none text-end text-tag leading-none text-muted">{{
                t.label
              }}</span>
              <span class="h-px flex-1" [class]="t.at === 0 ? 'bg-muted/40' : 'bg-line'"></span>
            </div>
          }
          <!-- Bars -->
          <div
            class="absolute inset-y-0 start-12 end-1 flex items-end gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
            tabindex="0"
            role="img"
            [attr.aria-label]="label()"
            (keydown)="key($event)"
            (mouseleave)="active.set(null)"
            (blur)="active.set(null)"
          >
            @for (p of points(); track p.at; let i = $index) {
              <div
                class="relative flex h-full min-w-0 flex-1 items-end justify-center"
                (mouseenter)="active.set(i)"
              >
                <span
                  class="block w-full max-w-9 rounded-t-[4px] transition-colors duration-150"
                  [class]="active() === i ? 'bg-accent' : p.value ? 'bg-ink/85' : 'bg-transparent'"
                  [style.height.%]="(p.value / top()) * 100"
                  [style.min-height.px]="p.value ? 2 : 0"
                ></span>
                @if (active() === i) {
                  <span
                    class="pointer-events-none absolute z-10 mb-2 whitespace-nowrap rounded-row bg-ink px-2.5 py-1.5 text-center text-tag text-on-ink shadow-[0_6px_18px_rgba(0,0,0,0.18)]"
                    [style.bottom.%]="(p.value / top()) * 100"
                    [class.start-0]="i < points().length / 4"
                    [class.end-0]="i > (points().length * 3) / 4"
                  >
                    <span class="block opacity-70">{{ when(p.at) }}</span>
                    <span class="num block font-semibold">{{ format()(p.value) }}</span>
                  </span>
                }
              </div>
            }
          </div>
        </div>
      </div>
      <!-- Some dates under the bars -->
      <div class="relative ms-12 me-1 h-4">
        @for (x of xLabels(); track x.i; let k = $index, n = $count) {
          <span
            class="num absolute top-0 -translate-x-1/2 whitespace-nowrap text-tag text-muted data-[odd=true]:max-sm:hidden"
            [attr.data-odd]="(n - 1 - k) % 2 === 1"
            [style.left.%]="((x.i + 0.5) / points().length) * 100"
            >{{ when(points()[x.i].at) }}</span
          >
        }
      </div>
      <table class="sr-only">
        <caption>
          {{
            label()
          }}
        </caption>
        <tbody>
          @for (p of points(); track p.at) {
            <tr>
              <th scope="row">{{ when(p.at) }}</th>
              <td>{{ format()(p.value) }}</td>
            </tr>
          }
        </tbody>
      </table>
    </figure>
  `,
})
export class BarChart {
  private readonly language = inject(LanguageService);

  readonly points = input.required<ReportPoint[]>();
  readonly bucket = input<ReportBucket>('DAY');
  /** What the chart shows, for screen readers. */
  readonly label = input('');
  /** A shorter chart, for a card on the console home (M4.5b-1). */
  readonly compact = input(false);
  /** How a value reads (a count, an amount). */
  readonly format = input<(value: number) => string>((v) => String(v));

  protected readonly active = signal<number | null>(null);
  protected readonly top = computed(() => {
    const values = this.points().map((p) => p.value);
    return scaleTop(
      Math.max(0, ...values),
      values.every((v) => Number.isInteger(v)),
    );
  });
  protected readonly ticks = computed(() => {
    const top = this.top();
    return [0, 0.25, 0.5, 0.75, 1].map((at) => ({ at, label: this.short(top * at) }));
  });
  /** Up to six dates, spread evenly, the last bar always among them. */
  protected readonly xLabels = computed(() => {
    const n = this.points().length;
    if (n === 0) return [];
    const every = Math.max(1, Math.ceil(n / 6));
    const out: { i: number }[] = [];
    for (let i = n - 1; i >= 0; i -= every) out.unshift({ i });
    return out;
  });

  protected when(at: string): string {
    const month = at.length === 7;
    return this.language.formatDate(`${month ? `${at}-01` : at}T00:00:00Z`, {
      ...(month ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }),
      timeZone: 'UTC',
    });
  }

  protected key(event: KeyboardEvent): void {
    const n = this.points().length;
    if (!n) return;
    const now = this.active();
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = now === null ? 0 : Math.min(n - 1, now + 1);
    else if (event.key === 'ArrowLeft') next = now === null ? n - 1 : Math.max(0, now - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = n - 1;
    if (next === null) return;
    event.preventDefault();
    this.active.set(next);
  }

  /** A guide line's value, short: 1.5K rather than 1,500. */
  private short(value: number): string {
    return this.language.formatNumber(value, { notation: 'compact', maximumFractionDigits: 1 });
  }
}
