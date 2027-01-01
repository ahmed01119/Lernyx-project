import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { Listbox, Option } from '@angular/aria/listbox';
import { LanguageService } from '../../core/i18n/language.service';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Pill switch with a sliding dark indicator (round 6) for two-to-four-way choices. Keyboard
 * behaviour (arrow keys follow the page direction, Home/End) comes from @angular/aria's listbox.
 */
@Component({
  selector: 'app-segmented',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Listbox, Option],
  template: `
    <div
      ngListbox
      orientation="horizontal"
      selectionMode="follow"
      focusMode="roving"
      [value]="selected()"
      (valueChange)="pick($event)"
      [attr.aria-label]="label()"
      class="relative grid rounded-full bg-row p-1"
      [style.grid-template-columns]="'repeat(' + options().length + ', minmax(0, 1fr))'"
    >
      <span
        aria-hidden="true"
        class="absolute inset-y-1 start-1 rounded-full bg-ink shadow-[0_4px_12px_rgba(0,0,0,0.12)] transition-transform duration-[360ms] ease-lx"
        [style.width]="'calc((100% - 8px) / ' + options().length + ')'"
        [style.transform]="transform()"
      ></span>
      @for (option of options(); track option.value) {
        <div
          ngOption
          [value]="option.value"
          [label]="option.label"
          class="relative flex h-9 cursor-pointer items-center justify-center rounded-full text-caption transition-colors duration-200 outline-none select-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
          [class]="
            option.value === value() ? 'font-semibold text-on-ink' : 'text-muted hover:text-fg'
          "
        >
          {{ option.label }}
        </div>
      }
    </div>
  `,
})
export class Segmented<T extends string> {
  private readonly language = inject(LanguageService);
  readonly options = input.required<SegmentOption<T>[]>();
  readonly label = input('');
  readonly value = model.required<T>();

  protected readonly selected = computed(() => [this.value()]);

  protected readonly transform = computed(() => {
    const index = Math.max(
      0,
      this.options().findIndex((o) => o.value === this.value()),
    );
    const sign = this.language.dir() === 'rtl' ? -1 : 1;
    return `translateX(${index * 100 * sign}%)`;
  });

  protected pick(values: T[]): void {
    const next = values[0];
    if (next && next !== this.value()) this.value.set(next);
  }
}
