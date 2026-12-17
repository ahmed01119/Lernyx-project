import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from './icon';

export type ButtonVariant = 'accent' | 'ink' | 'outline' | 'ghost';

const VARIANTS: Record<ButtonVariant, string> = {
  // The one red primary action of a screen (R1).
  accent:
    'bg-accent text-on-accent shadow-[0_6px_16px_var(--lx-accent-soft)] hover:shadow-[0_10px_22px_var(--lx-accent-soft)] hover:brightness-95',
  ink: 'bg-ink text-on-ink hover:opacity-90',
  outline: 'border border-line bg-card text-fg hover:bg-row',
  ghost: 'bg-transparent text-fg hover:bg-row',
};

/**
 * Pill button (round 6). `loading` shows a spinner and blocks clicks; `done` shows a check for the
 * moment between success and the next page.
 */
@Component({
  // An attribute selector keeps the native <button>/<a> (keyboard, forms, links) instead of a wrapper.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'button[appButton], a[appButton]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: {
    '[class]': 'classes()',
    '[attr.aria-busy]': 'loading() || null',
    '[attr.aria-disabled]': 'loading() || null',
    '[style.pointer-events]': 'loading() || done() ? "none" : null',
  },
  template: `
    <span class="relative inline-flex items-center justify-center gap-2">
      <span
        class="inline-flex items-center gap-2 transition-opacity duration-150"
        [class.opacity-0]="loading() || done()"
      >
        <ng-content />
      </span>
      @if (loading()) {
        <span
          aria-hidden="true"
          class="absolute size-[18px] animate-[lx-spin_700ms_linear_infinite] rounded-full border-2 border-current border-e-transparent"
        ></span>
      } @else if (done()) {
        <app-icon
          name="check"
          [size]="20"
          [stroke]="2.4"
          class="absolute animate-[lx-pop_260ms_var(--ease-lx)]"
        />
      }
    </span>
  `,
})
export class Button {
  readonly variant = input<ButtonVariant>('ink');
  readonly loading = input(false);
  readonly done = input(false);
  readonly block = input(false);
  readonly size = input<'md' | 'sm'>('md');

  protected readonly classes = computed(() =>
    [
      'inline-flex items-center justify-center rounded-full font-semibold no-underline cursor-pointer',
      'transition-[background-color,box-shadow,transform,filter,opacity] duration-150 ease-lx',
      'active:scale-[0.97] hover:-translate-y-px disabled:pointer-events-none disabled:opacity-50',
      this.size() === 'sm' ? 'h-9 px-4 text-caption' : 'h-11 px-5 text-body',
      this.block() ? 'w-full' : '',
      VARIANTS[this.variant()],
    ].join(' '),
  );
}
