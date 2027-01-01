import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon } from '../../shared/ui/icon';

/**
 * A book's cover at 3:4: the teacher's picture, or a plain cover with the title until there is one
 * (M1.6). The parent sets the width.
 */
@Component({
  selector: 'app-book-cover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block' },
  template: `
    <div
      class="relative flex aspect-[3/4] w-full flex-col justify-between overflow-hidden rounded-row bg-ink p-3 text-on-ink shadow-card ring-1 ring-line"
    >
      @if (url(); as src) {
        <img [src]="src" alt="" class="absolute inset-0 size-full object-cover" loading="lazy" />
      } @else {
        <app-icon name="book" [size]="18" class="opacity-60" />
        <span class="line-clamp-4 text-caption leading-snug font-semibold"
          ><bdi>{{ title() }}</bdi></span
        >
      }
    </div>
  `,
})
export class BookCover {
  readonly url = input<string | null>(null);
  readonly title = input('');
}
