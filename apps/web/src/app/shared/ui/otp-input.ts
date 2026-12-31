import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  forwardRef,
  input,
  signal,
  viewChildren,
} from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { toAsciiDigits } from '@edu/shared';

/**
 * One box per digit. Typing moves forward, Backspace moves back, pasting fills every box, and so
 * does a phone's keyboard offering the code from the message (it types all of it into one box).
 * Digits are always left to right, also in Arabic pages. Arabic-Indic digits are accepted.
 */
@Component({
  selector: 'app-otp-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => OtpInput), multi: true }],
  host: { class: 'block' },
  template: `
    <div
      dir="ltr"
      role="group"
      [attr.aria-label]="label()"
      class="flex justify-center gap-2 sm:gap-2.5"
    >
      @for (i of slots(); track i) {
        <input
          #box
          [id]="i === 0 ? inputId() : null"
          type="text"
          inputmode="numeric"
          [attr.maxlength]="length()"
          [attr.autocomplete]="i === 0 ? 'one-time-code' : 'off'"
          [attr.aria-label]="label() + ' ' + (i + 1)"
          [attr.aria-invalid]="invalid() || null"
          [value]="digits()[i] ?? ''"
          [disabled]="disabled()"
          (input)="onInput(i, $event)"
          (keydown)="onKey(i, $event)"
          (paste)="onPaste(i, $event)"
          (focus)="select($event)"
          (blur)="onTouched()"
          class="num size-12 rounded-row border text-center text-kpi font-semibold text-fg outline-none transition-[border-color,background-color,box-shadow,transform] duration-150 ease-lx focus:border-ink focus:bg-card focus:shadow-[0_0_0_4px_var(--lx-line)] sm:size-[52px]"
          [class]="
            digits()[i]
              ? 'border-ink bg-card animate-[lx-pop_220ms_var(--ease-lx)]'
              : invalid()
                ? 'border-accent bg-row'
                : 'border-transparent bg-row'
          "
        />
      }
    </div>
  `,
})
export class OtpInput implements ControlValueAccessor {
  readonly length = input(6);
  readonly inputId = input('otp');
  readonly label = input('');
  readonly invalid = input(false);

  protected readonly digits = signal<string[]>([]);
  protected readonly disabled = signal(false);
  protected readonly slots = computed(() => Array.from({ length: this.length() }, (_, i) => i));
  private readonly boxes = viewChildren<ElementRef<HTMLInputElement>>('box');

  private onChange: (value: string) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  protected onInput(index: number, event: Event): void {
    const target = event.target as HTMLInputElement;
    const typed = toAsciiDigits(target.value).replace(/\D/g, '');
    if (typed.length >= this.length()) {
      target.value = typed[index] ?? '';
      this.commit(typed.slice(0, this.length()).split(''));
      this.focus(this.length() - 1);
      return;
    }
    const digit = typed.slice(-1);
    target.value = digit;
    this.setDigit(index, digit);
    if (digit) this.focus(index + 1);
  }

  protected onKey(index: number, event: KeyboardEvent): void {
    if (event.key === 'Backspace' && !this.digits()[index]) {
      event.preventDefault();
      this.setDigit(index - 1, '');
      this.focus(index - 1);
    } else if (event.key === 'ArrowLeft') {
      this.focus(index - 1);
    } else if (event.key === 'ArrowRight') {
      this.focus(index + 1);
    }
  }

  protected onPaste(index: number, event: ClipboardEvent): void {
    const pasted = toAsciiDigits(event.clipboardData?.getData('text') ?? '').replace(/\D/g, '');
    if (!pasted) return;
    event.preventDefault();
    const next = [...this.digits()];
    for (let i = 0; i < pasted.length && index + i < this.length(); i++)
      next[index + i] = pasted[i]!;
    this.commit(next);
    this.focus(Math.min(index + pasted.length, this.length() - 1));
  }

  protected select(event: FocusEvent): void {
    (event.target as HTMLInputElement).select();
  }

  private setDigit(index: number, digit: string): void {
    if (index < 0) return;
    const next = [...this.digits()];
    next[index] = digit;
    this.commit(next);
  }

  private commit(next: string[]): void {
    this.digits.set(next);
    this.onChange(next.join('').slice(0, this.length()));
  }

  private focus(index: number): void {
    const box = this.boxes()[index];
    if (box) box.nativeElement.focus();
  }

  writeValue(value: string | null): void {
    this.digits.set((value ?? '').split('').slice(0, this.length()));
    if (!value) this.focus(0);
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
