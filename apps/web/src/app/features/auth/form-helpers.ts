import { signal } from '@angular/core';
import {
  type AbstractControl,
  type FormGroup,
  type ValidationErrors,
  type ValidatorFn,
} from '@angular/forms';
import { PASSWORD_MIN_LENGTH, parseIdentifier } from '@edu/shared';
import { type ApiError, toApiError } from '../../core/api/api-error';

// Client checks mirror the shared schemas and return the same field error codes, so client and
// server errors are translated the same way (FIELD_ERROR_CODES).

const fieldError = (code: string): ValidationErrors => ({ code });

export const required: ValidatorFn = (c) =>
  c.value === null || c.value === undefined || String(c.value).trim() === ''
    ? fieldError('REQUIRED')
    : null;

export const identifier: ValidatorFn = (c) =>
  !c.value || parseIdentifier(String(c.value)) ? null : fieldError('INVALID_IDENTIFIER');

export const email: ValidatorFn = (c) => {
  if (!c.value) return null;
  return parseIdentifier(String(c.value))?.kind === 'email' ? null : fieldError('EMAIL_REQUIRED');
};

export const password: ValidatorFn = (c) =>
  !c.value || String(c.value).length >= PASSWORD_MIN_LENGTH
    ? null
    : fieldError('PASSWORD_TOO_SHORT');

export const minLength =
  (n: number): ValidatorFn =>
  (c) =>
    !c.value || String(c.value).trim().length >= n ? null : fieldError('TOO_SHORT');

export const mustBeTrue: ValidatorFn = (c) =>
  c.value === true ? null : fieldError('TERMS_NOT_ACCEPTED');

/**
 * Submit state for a form: busy flag, the top-level error, and server field errors that clear
 * when the user edits that field.
 */
export class FormState {
  readonly busy = signal(false);
  readonly error = signal<ApiError | null>(null);
  /** True for a moment after a failed submit; bind it to `lx-shake` on the form. */
  readonly shake = signal(false);
  private readonly serverFields = signal<Record<string, string>>({});

  constructor(private readonly form: FormGroup) {
    for (const [name, control] of Object.entries(form.controls)) {
      control.valueChanges.subscribe(() => {
        if (this.serverFields()[name]) {
          this.serverFields.update(({ [name]: _removed, ...rest }) => rest);
        }
      });
    }
  }

  /** The field error code to show: client check after touch/submit, else the server's. */
  field(name: string): string | null {
    const control: AbstractControl | null = this.form.get(name);
    const client =
      control && (control.touched || control.dirty)
        ? (control.errors?.['code'] as string | undefined)
        : undefined;
    return client ?? this.serverFields()[name] ?? null;
  }

  /** Runs the submit when the form is valid; maps API errors to the form. */
  async submit(action: () => Promise<unknown>): Promise<boolean> {
    this.form.markAllAsTouched();
    if (this.busy()) return false;
    if (this.form.invalid) {
      this.nudge();
      return false;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
      return true;
    } catch (e) {
      const error = toApiError(e);
      const fields: Record<string, string> = {};
      for (const f of error.fieldErrors) fields[f.field] = f.code;
      this.serverFields.set(fields);
      // A validation failure with field messages needs no extra banner.
      this.error.set(error.code === 'VALIDATION_FAILED' && error.fieldErrors.length ? null : error);
      this.nudge();
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private nudge(): void {
    this.shake.set(false);
    requestAnimationFrame(() => {
      this.shake.set(true);
      setTimeout(() => this.shake.set(false), 450);
    });
  }
}
