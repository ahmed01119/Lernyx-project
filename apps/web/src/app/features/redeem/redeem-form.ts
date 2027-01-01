import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { Router } from '@angular/router';
import { CODE_LENGTH, formatCode, normalizeCode, type RedeemResult } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { FormState, required } from '../auth/form-helpers';
import { RedeemApi } from './redeem.api';

const accessCode: ValidatorFn = (c) =>
  !c.value || normalizeCode(String(c.value)) ? null : { code: 'INVALID_CODE' };

/**
 * The box a student types an access code in (M2.2b), on the redeem page and on course and book
 * pages. A visitor is taken to the redeem page with their code, which survives signing in.
 */
@Component({
  selector: 'app-redeem-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, LxCountPipe, Alert, Button, FormField],
  host: { class: 'block' },
  template: `
    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-3"
      [class.lx-shake]="state.shake()"
      novalidate
    >
      @if (state.error(); as e) {
        <app-alert>
          {{ e.messageKey | transloco }}
          @if (triesLeft(); as n) {
            <span class="num">{{ n | lxCount: 'redeem.triesLeft' }}</span>
          }
        </app-alert>
      }
      <app-field
        for="access-code"
        [label]="'redeem.code' | transloco"
        [hint]="'redeem.codeHint' | transloco"
        [error]="state.field('code')"
      >
        <input
          id="access-code"
          class="lx-input num text-center font-semibold tracking-[0.12em]"
          formControlName="code"
          dir="ltr"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          placeholder="XXXX-XXXX-XXXX"
          maxlength="24"
          (input)="group($event)"
          [attr.aria-invalid]="!!state.field('code')"
        />
      </app-field>
      <button appButton type="submit" variant="accent" [block]="true" [loading]="state.busy()">
        {{ 'redeem.submit' | transloco }}
      </button>
    </form>
  `,
})
export class RedeemForm {
  private readonly api = inject(RedeemApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** A code to start with, from a card's QR link. */
  readonly code = input<string>();
  readonly redeemed = output<RedeemResult>();

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [required, accessCode]],
  });
  protected readonly state = new FormState(this.form);
  /** Said only once few tries are left; with none left the next try has its own message. */
  protected readonly triesLeft = computed(() => {
    const left = this.state.error()?.details['triesLeft'];
    return typeof left === 'number' && left <= 3 ? left : 0;
  });

  constructor() {
    effect(() => {
      const code = this.code();
      if (code) untracked(() => this.form.controls.code.setValue(grouped(code)));
    });
  }

  /** Dashes appear by themselves, only while typing at the end: elsewhere the cursor would jump. */
  protected group(event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.selectionStart !== field.value.length) return;
    if ((event as InputEvent).inputType?.startsWith('delete')) return;
    this.form.controls.code.setValue(grouped(field.value));
  }

  protected async submit(): Promise<void> {
    const code = this.form.controls.code.value;
    if (this.form.valid && this.auth.status() !== 'authenticated') {
      await this.router.navigate(['/redeem'], { queryParams: { code: grouped(code) } });
      return;
    }
    let result: RedeemResult | undefined;
    const ok = await this.state.submit(async () => (result = await this.api.redeem(code)));
    if (ok && result) {
      this.form.reset();
      this.redeemed.emit(result);
    }
  }
}

/** What was typed so far as `ABCD-EFGH-JK`; wrong characters stay, for the check to point out. */
function grouped(typed: string): string {
  const plain = typed.toUpperCase().replace(/[\s-]/g, '');
  return plain.length > CODE_LENGTH ? typed : formatCode(plain);
}
