import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { OtpInput } from '../../shared/ui/otp-input';
import { PasswordField } from '../../shared/ui/password-field';
import { EmptyState } from '../../shared/ui/states';
import { FormState, password, required } from './form-helpers';

/** Second step of password reset: the code and the new password together. */
@Component({
  selector: 'app-reset-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    OtpInput,
    PasswordField,
    EmptyState,
  ],
  template: `
    @if (pending(); as p) {
      <h1 class="lx-rise m-0 text-kpi font-semibold" style="--i: 1">
        {{ 'auth.reset.title' | transloco }}
      </h1>
      <p class="lx-rise mt-1 mb-6 text-caption text-muted" style="--i: 1">
        {{
          'auth.verify.sentTo'
            | transloco: { channel: ('auth.verify.channel.' + p.challenge.channel | transloco) }
        }}
        <bdi dir="ltr" class="font-medium text-fg">{{ p.challenge.destination }}</bdi>
      </p>

      @if (state.error(); as error) {
        <app-alert class="mb-4">{{ error.messageKey | transloco }}</app-alert>
      }

      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="flex flex-col gap-4"
        [class.lx-shake]="state.shake()"
        novalidate
      >
        <app-field
          class="lx-rise"
          style="--i: 2"
          for="code"
          [label]="'auth.verify.code' | transloco"
          [error]="state.field('code')"
        >
          <app-otp-input
            formControlName="code"
            inputId="code"
            [label]="'auth.verify.code' | transloco"
          />
        </app-field>
        <app-field
          class="lx-rise"
          style="--i: 3"
          for="newPassword"
          [label]="'auth.reset.newPassword' | transloco"
          [hint]="'auth.register.passwordHint' | transloco"
          [error]="state.field('newPassword')"
        >
          <app-password-field
            inputId="newPassword"
            formControlName="newPassword"
            autocomplete="new-password"
            [meter]="true"
            [invalid]="!!state.field('newPassword')"
          />
        </app-field>
        <button
          appButton
          type="submit"
          variant="accent"
          [block]="true"
          [loading]="state.busy()"
          class="lx-rise"
          style="--i: 4"
        >
          {{ 'auth.reset.submit' | transloco }}
        </button>
      </form>
    } @else {
      <app-empty-state icon="clock" [title]="'auth.verify.noChallenge' | transloco">
        <a routerLink="/auth/forgot" class="text-caption font-medium text-fg">{{
          'auth.forgot.title' | transloco
        }}</a>
      </app-empty-state>
    }
  `,
})
export class ResetPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly pending = computed(() => {
    const p = this.auth.pending();
    return p?.purpose === 'reset' ? p : null;
  });

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [required]],
    newPassword: ['', [required, password]],
  });
  protected readonly state = new FormState(this.form);

  protected async submit(): Promise<void> {
    const { code, newPassword } = this.form.getRawValue();
    const ok = await this.state.submit(() => this.auth.resetPassword(code, newPassword));
    if (ok) await this.router.navigate(['/auth/login'], { queryParams: { reset: 1 } });
  }
}
