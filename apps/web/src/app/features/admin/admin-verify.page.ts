import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AdminAccess } from '../../core/admin/admin-access';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { OtpInput } from '../../shared/ui/otp-input';
import { FormState, required } from '../auth/form-helpers';
import { DONE_PAUSE_MS } from '../auth/login.page';

/**
 * Super Admin second step (section 10.7): the 6-digit code from the authenticator app. Accepted
 * once per device for 12 hours; 5 wrong codes lock the check for 15 minutes.
 */
@Component({
  selector: 'app-admin-verify-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, Alert, Button, Icon, OtpInput],
  template: `
    <div class="lx-rise flex flex-col items-center text-center" style="--i: 1">
      <span class="mb-4 flex size-14 items-center justify-center rounded-full bg-ink text-on-ink">
        <app-icon name="shield" [size]="22" />
      </span>
      <h1 class="m-0 text-kpi font-semibold">{{ 'admin.verify.title' | transloco }}</h1>
      <p class="mt-1 mb-0 text-caption text-muted">{{ 'admin.verify.body' | transloco }}</p>
    </div>

    <div class="mt-6 flex flex-col gap-4">
      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }
      <form [formGroup]="form" (ngSubmit)="submit()" class="flex flex-col gap-5" novalidate>
        <app-otp-input
          class="lx-rise"
          style="--i: 2"
          formControlName="code"
          inputId="code"
          [label]="'admin.verify.code' | transloco"
          [invalid]="!!state.error()"
          [class.lx-shake]="state.shake()"
        />
        <button
          appButton
          type="submit"
          variant="accent"
          [block]="true"
          [loading]="state.busy()"
          [done]="done()"
          class="lx-rise"
          style="--i: 3"
        >
          {{ 'admin.verify.submit' | transloco }}
        </button>
      </form>
      <p class="lx-rise m-0 text-center text-caption text-muted" style="--i: 4">
        {{ 'admin.verify.lost' | transloco }}
      </p>
      <a
        routerLink="/"
        class="lx-rise text-center text-caption font-medium text-fg"
        style="--i: 5"
        >{{ 'admin.verify.back' | transloco }}</a
      >
    </div>
  `,
})
export class AdminVerifyPage {
  private readonly access = inject(AdminAccess);
  private readonly router = inject(Router);

  readonly next = input<string>();

  protected readonly form = inject(NonNullableFormBuilder).group({ code: ['', [required]] });
  protected readonly state = new FormState(this.form);
  protected readonly done = signal(false);

  constructor() {
    // Submit as soon as the last digit is typed.
    // The form's changes, not the field's: see VerifyPage.
    this.form.valueChanges.subscribe(({ code }) => {
      if (code?.length === 6) void this.submit();
    });
  }

  protected async submit(): Promise<void> {
    if (this.form.controls.code.value.length !== 6 || this.state.busy()) return;
    const ok = await this.state.submit(() => this.access.verify(this.form.controls.code.value));
    if (!ok) {
      this.form.controls.code.setValue('', { emitEvent: false });
      return;
    }
    this.done.set(true);
    await new Promise((r) => setTimeout(r, DONE_PAUSE_MS));
    // Only a page of the admin area; anything else would be an open redirect.
    const next = this.next();
    await this.router.navigateByUrl(next?.startsWith('/admin') ? next : '/admin');
  }
}
