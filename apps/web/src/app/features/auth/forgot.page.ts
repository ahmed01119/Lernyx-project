import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { FormState, identifier, required } from './form-helpers';

@Component({
  selector: 'app-forgot-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, Alert, Button, FormField],
  template: `
    <div class="lx-rise" style="--i: 1">
      <h1 class="m-0 text-kpi font-semibold">{{ 'auth.forgot.title' | transloco }}</h1>
      <p class="mt-1 mb-6 text-caption text-muted">{{ 'auth.forgot.subtitle' | transloco }}</p>
    </div>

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
        for="identifier"
        [label]="'auth.login.identifier' | transloco"
        [hint]="'auth.login.identifierHint' | transloco"
        [error]="state.field('identifier')"
      >
        <input
          class="lx-input"
          id="identifier"
          formControlName="identifier"
          autocomplete="username"
          inputmode="email"
          dir="auto"
          [attr.aria-invalid]="!!state.field('identifier')"
        />
      </app-field>
      <button
        appButton
        type="submit"
        variant="accent"
        [block]="true"
        [loading]="state.busy()"
        class="lx-rise"
        style="--i: 3"
      >
        {{ 'auth.forgot.submit' | transloco }}
      </button>
    </form>

    <p class="lx-rise mt-6 mb-0 text-center text-caption" style="--i: 4">
      <a routerLink="/auth/login" class="text-muted">{{ 'auth.forgot.backToLogin' | transloco }}</a>
    </p>
  `,
})
export class ForgotPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly form = inject(NonNullableFormBuilder).group({
    identifier: ['', [required, identifier]],
  });
  protected readonly state = new FormState(this.form);

  protected async submit(): Promise<void> {
    const ok = await this.state.submit(() =>
      this.auth.forgotPassword(this.form.controls.identifier.value),
    );
    if (ok) await this.router.navigate(['/auth/reset']);
  }
}
