import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  signal,
} from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';

/** 0 = empty, 1 weak … 4 strong. A hint for the user; the API has the final word. */
export function passwordStrength(value: string): 0 | 1 | 2 | 3 | 4 {
  if (!value) return 0;
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  return Math.max(1, Math.min(4, score)) as 1 | 2 | 3 | 4;
}

const STRENGTH_COLOR = ['', 'bg-accent', 'bg-accent', 'bg-ink', 'bg-positive'];

/** Password input with show/hide, and an optional strength meter for new passwords. */
@Component({
  selector: 'app-password-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PasswordField), multi: true },
  ],
  host: { class: 'flex flex-col gap-2' },
  template: `
    <div class="lx-input flex items-center gap-2 ps-3.5 pe-0">
      <input
        [id]="inputId()"
        [type]="visible() ? 'text' : 'password'"
        [attr.autocomplete]="autocomplete()"
        [attr.aria-invalid]="invalid() || null"
        [attr.aria-describedby]="describedBy() || null"
        [value]="value()"
        [disabled]="disabled()"
        (input)="onInput($event)"
        (blur)="onTouched()"
        class="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-fg outline-none"
      />
      <button
        type="button"
        (click)="visible.set(!visible())"
        [attr.aria-pressed]="visible()"
        [attr.aria-label]="(visible() ? 'common.hidePassword' : 'common.showPassword') | transloco"
        class="flex h-full w-11 flex-none items-center justify-center border-0 bg-transparent text-muted transition-colors duration-150 hover:text-fg"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z" />
          <circle cx="12" cy="12" r="3" />
          @if (visible()) {
            <path
              d="M3 3l18 18"
              class="animate-[lx-draw_200ms_var(--ease-lx)]"
              pathLength="1"
              stroke-dasharray="1"
            />
          }
        </svg>
      </button>
    </div>
    @if (meter() && value()) {
      <div class="flex items-center gap-3" aria-live="polite">
        <div class="grid flex-1 grid-cols-4 gap-1.5" aria-hidden="true">
          @for (step of [1, 2, 3, 4]; track step) {
            <span class="h-1.5 overflow-hidden rounded-full bg-track">
              <span
                class="block h-full origin-left rtl:origin-right rounded-full transition-transform duration-300 ease-lx"
                [class]="strengthColor()"
                [style.transform]="step <= strength() ? 'scaleX(1)' : 'scaleX(0)'"
              ></span>
            </span>
          }
        </div>
        <span class="w-14 text-end text-tag text-muted">{{
          'common.strength.' + strength() | transloco
        }}</span>
      </div>
    }
  `,
})
export class PasswordField implements ControlValueAccessor {
  readonly inputId = input.required<string>();
  readonly autocomplete = input('current-password');
  readonly meter = input(false);
  readonly invalid = input(false);
  readonly describedBy = input<string | null>(null);

  protected readonly value = signal('');
  protected readonly visible = signal(false);
  protected readonly disabled = signal(false);
  protected readonly strength = computed(() => passwordStrength(this.value()));
  protected readonly strengthColor = computed(() => STRENGTH_COLOR[this.strength()]);

  private onChange: (value: string) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  protected onInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.value.set(value);
    this.onChange(value);
  }

  writeValue(value: string | null): void {
    this.value.set(value ?? '');
  }
  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }
}
