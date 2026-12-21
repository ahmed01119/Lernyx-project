import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

const STAR = 'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45 6.2 20.5l1.1-6.45-4.7-4.6 6.5-.95z';
const FIVE = [1, 2, 3, 4, 5];

/** A rating shown as stars, parts of a star included. Read out as "4.6 out of 5". */
@Component({
  selector: 'app-stars',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'inline-flex flex-none' },
  template: `
    <span
      role="img"
      class="relative inline-flex text-star"
      [attr.aria-label]="'reviews.outOf5' | transloco: { n: value() }"
    >
      <span class="inline-flex text-track" aria-hidden="true">
        @for (n of five; track n) {
          <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24">
            <path [attr.d]="star" fill="currentColor" />
          </svg>
        }
      </span>
      <!-- The filled ones over them, cut at the value from the start side. -->
      <span
        class="absolute inset-y-0 start-0 inline-flex overflow-hidden"
        aria-hidden="true"
        [style.width.%]="share()"
      >
        @for (n of five; track n) {
          <svg class="flex-none" [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24">
            <path [attr.d]="star" fill="currentColor" />
          </svg>
        }
      </span>
    </span>
  `,
})
export class Stars {
  readonly value = input.required<number>();
  readonly size = input(16);
  protected readonly star = STAR;
  protected readonly five = FIVE;
  protected readonly share = computed(() => (this.value() / 5) * 100);
}

/** Choosing 1 to 5 stars: radio buttons, so arrow keys and screen readers work as usual. */
@Component({
  selector: 'app-star-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'block' },
  template: `
    <fieldset class="m-0 flex items-center gap-3 border-0 p-0">
      <legend class="sr-only">{{ 'reviews.yourStars' | transloco }}</legend>
      <span class="flex" (mouseleave)="over.set(0)">
        @for (n of five; track n) {
          <label
            class="cursor-pointer rounded-full p-1 transition-transform duration-150 hover:scale-110 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
            [class]="n <= shown() ? 'text-star' : 'text-track'"
            (mouseenter)="over.set(n)"
          >
            <input
              type="radio"
              class="sr-only"
              [name]="name"
              [value]="n"
              [checked]="value() === n"
              [attr.aria-label]="'reviews.outOf5' | transloco: { n: n }"
              (change)="value.set(n)"
            />
            <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true">
              <path [attr.d]="star" fill="currentColor" />
            </svg>
          </label>
        }
      </span>
      <span class="text-caption text-muted" aria-hidden="true">
        @if (shown()) {
          {{ 'reviews.word.' + shown() | transloco }}
        }
      </span>
    </fieldset>
  `,
})
export class StarInput {
  readonly value = model(0);
  protected readonly over = signal(0);
  protected readonly shown = computed(() => this.over() || this.value());
  protected readonly star = STAR;
  protected readonly five = FIVE;
  protected readonly name = `stars-${nextId++}`;
}

let nextId = 0;
