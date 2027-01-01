import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { CourseRating } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Stars } from '../../shared/ui/stars';

/** The average in large type, and a bar for each number of stars. */
@Component({
  selector: 'app-rating-spread',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Stars],
  host: { class: 'block' },
  template: `
    @let r = rating();
    <div class="flex flex-wrap items-center gap-x-10 gap-y-5">
      <div class="flex flex-col items-start gap-1.5">
        <span class="num text-[52px] leading-none font-semibold">{{
          language.formatNumber(r.average)
        }}</span>
        <app-stars [value]="r.average" [size]="18" />
        <span class="num text-caption text-muted">{{ r.count | lxCount: 'reviews.count' }}</span>
      </div>
      <dl class="m-0 flex min-w-56 flex-1 flex-col gap-1.5">
        @for (n of [5, 4, 3, 2, 1]; track n) {
          <div class="flex items-center gap-3">
            <dt class="num w-3 text-caption text-muted">
              <span class="sr-only">{{ 'reviews.outOf5' | transloco: { n: n } }}</span><span
                aria-hidden="true"
                >{{ n }}</span
              >
            </dt>
            <span class="h-2 flex-1 overflow-hidden rounded-full bg-row" aria-hidden="true">
              <span
                class="block h-full rounded-full bg-star"
                [style.width.%]="(r.stars[n - 1] / r.count) * 100"
              ></span>
            </span>
            <dd class="num m-0 w-8 text-end text-caption text-muted">{{ r.stars[n - 1] }}</dd>
          </div>
        }
      </dl>
    </div>
  `,
})
export class RatingSpread {
  readonly rating = input.required<CourseRating>();
  protected readonly language = inject(LanguageService);
}
