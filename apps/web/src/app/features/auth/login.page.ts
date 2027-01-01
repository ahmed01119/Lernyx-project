import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Landing } from '../../core/auth/guards';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { PasswordField } from '../../shared/ui/password-field';
import { FormState, identifier, required } from './form-helpers';

/** How long the button shows its check before the next page opens. */
export const DONE_PAUSE_MS = 380;

@Component({
  selector: 'app-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    FormField,
    PasswordField,
  ],
  template: `
    <div class="lx-rise" style="--i: 1">
      <p class="m-0 text-caption font-medium text-accent-text">
        {{ 'auth.login.welcome' | transloco }}
      </p>
      <h1 class="m-0 mt-1 text-kpi font-semibold">{{ 'auth.login.title' | transloco }}</h1>
      <p class="mt-1 mb-6 text-caption text-muted">{{ 'auth.login.subtitle' | transloco }}</p>
    </div>

    <div
      class="flex flex-col gap-3 empty:hidden"
      [class.mb-4]="reset() || closed() || state.error()"
    >
      @if (reset()) {
        <app-alert tone="success">{{ 'auth.reset.done' | transloco }}</app-alert>
      }
      @if (comeBack(); as until) {
        <div role="alert" class="flex flex-col items-start gap-3 rounded-row bg-row p-4">
          <p class="m-0 text-caption">
            {{ 'auth.login.closedAsk' | transloco: { date: (until | lxDate: day) } }}
          </p>
          <button
            appButton
            type="button"
            size="sm"
            variant="ink"
            [loading]="state.busy()"
            (click)="submit(true)"
          >
            {{ 'auth.login.restore' | transloco }}
          </button>
        </div>
      } @else if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      } @else if (closed(); as until) {
        <app-alert tone="success">{{
          'auth.login.closed' | transloco: { date: (until | lxDate: day) }
        }}</app-alert>
      }
    </div>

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
          id="identifier"
          class="lx-input"
          formControlName="identifier"
          autocomplete="username"
          inputmode="email"
          dir="auto"
          [attr.aria-invalid]="!!state.field('identifier')"
        />
      </app-field>

      <app-field
        class="lx-rise"
        style="--i: 3"
        for="password"
        [label]="'auth.login.password' | transloco"
        [error]="state.field('password')"
      >
        <app-password-field
          inputId="password"
          formControlName="password"
          [invalid]="!!state.field('password')"
        />
      </app-field>

      <a
        routerLink="/auth/forgot"
        class="lx-rise -mt-1 self-start text-caption text-accent-text no-underline hover:underline"
        style="--i: 4"
      >
        {{ 'auth.login.forgot' | transloco }}
      </a>

      <button
        appButton
        type="submit"
        variant="accent"
        [block]="true"
        [loading]="state.busy()"
        [done]="done()"
        class="lx-rise"
        style="--i: 5"
      >
        {{ 'auth.login.submit' | transloco }}
      </button>
    </form>

    <p class="lx-rise mt-6 mb-0 text-center text-caption text-muted" style="--i: 6">
      {{ 'auth.login.noAccount' | transloco }}
      <a
        routerLink="/auth/register"
        [queryParams]="{ next: next() ?? null }"
        class="font-semibold text-fg underline-offset-4 hover:underline"
        >{{ 'auth.login.register' | transloco }}</a
      >
    </p>
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly landing = inject(Landing);
  private readonly router = inject(Router);

  /** Route query params (withComponentInputBinding). */
  readonly next = input<string>();
  readonly reset = input<string>();
  /** Just closed: until when signing in brings the account back (M11.2). */
  readonly closed = input<string | undefined, string | undefined>(undefined, {
    transform: (v) => (v && !Number.isNaN(Date.parse(v)) ? v : undefined),
  });

  protected readonly form = inject(NonNullableFormBuilder).group({
    identifier: ['', [required, identifier]],
    password: ['', [required]],
  });
  protected readonly state = new FormState(this.form);
  protected readonly done = signal(false);
  protected readonly day: Intl.DateTimeFormatOptions = { dateStyle: 'long' };
  /** The account signing in was closed by its owner: until when it can come back. */
  protected readonly comeBack = computed(() => {
    const error = this.state.error();
    const until = error?.code === 'AUTH_ACCOUNT_CLOSED' ? error.details['erasedAfter'] : null;
    return typeof until === 'string' ? until : null;
  });

  protected async submit(restore = false): Promise<void> {
    const { identifier: id, password } = this.form.getRawValue();
    let status: string | undefined;
    const ok = await this.state.submit(
      async () => (status = await this.auth.login(id, password, restore)),
    );
    if (!ok) return;
    if (status === 'OTP_REQUIRED') {
      await this.router.navigate(['/auth/verify'], { queryParams: { next: this.next() ?? null } });
      return;
    }
    this.done.set(true);
    await new Promise((r) => setTimeout(r, DONE_PAUSE_MS));
    await this.landing.go(this.next());
  }
}
