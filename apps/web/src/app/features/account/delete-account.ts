import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { ACCOUNT_CLOSURE_DAYS, type CurrentUser } from '@edu/shared';
import { AuthService } from '../../core/auth/auth.service';
import { SUPPORT_EMAIL } from '../../core/support-email';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { PasswordField } from '../../shared/ui/password-field';
import { FormState, required } from '../auth/form-helpers';
import { NotificationsApi } from '../notifications/notifications.api';

/**
 * Deleting one's own account (M11.2, D124): what is lost, then the password. The owner of a
 * workspace is told to write to Lernova instead, since students paid for what is in it.
 */
@Component({
  selector: 'app-delete-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, PasswordField],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col">
      <h2 class="m-0 text-heading font-semibold">{{ 'account.delete.title' | transloco }}</h2>
      <span class="text-caption text-muted">{{
        'account.delete.subtitle' | transloco: { days }
      }}</span>
    </div>
    @if (owner()) {
      <p class="m-0 text-caption">
        {{ 'account.delete.owner' | transloco }}
        @if (email) {
          <a [href]="'mailto:' + email" class="font-medium text-fg"
            ><bdi dir="ltr">{{ email }}</bdi></a
          >
        }
      </p>
    } @else if (!open()) {
      <button
        appButton
        type="button"
        size="sm"
        variant="outline"
        class="self-start"
        (click)="open.set(true)"
      >
        {{ 'account.delete.start' | transloco }}
      </button>
    } @else {
      <ul class="m-0 flex list-disc flex-col gap-1.5 ps-5 text-caption">
        @for (line of losses(); track line) {
          <li>{{ 'account.delete.lose.' + line | transloco: { days } }}</li>
        }
      </ul>
      @if (state.error(); as error) {
        <app-alert>{{ error.messageKey | transloco }}</app-alert>
      }
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="flex max-w-[400px] flex-col gap-3"
        [class.lx-shake]="state.shake()"
        novalidate
      >
        <app-field
          for="delete-password"
          [label]="'account.delete.password' | transloco"
          [error]="state.field('password')"
        >
          <app-password-field
            inputId="delete-password"
            formControlName="password"
            [invalid]="!!state.field('password')"
          />
        </app-field>
        <div class="flex flex-wrap items-center gap-2">
          <button appButton type="submit" variant="accent" [loading]="state.busy()">
            {{ 'account.delete.submit' | transloco }}
          </button>
          <button appButton type="button" variant="ghost" (click)="cancel()">
            {{ 'common.cancel' | transloco }}
          </button>
        </div>
      </form>
    }
  `,
})
export class DeleteAccount {
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationsApi);
  private readonly router = inject(Router);

  readonly roles = input.required<CurrentUser['roles']>();
  /** Owns a workspace that is open or waiting for review. */
  readonly owner = input(false);

  protected readonly email = inject(SUPPORT_EMAIL);
  protected readonly days = ACCOUNT_CLOSURE_DAYS;
  protected readonly open = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({ password: ['', [required]] });
  protected readonly state = new FormState(this.form);

  protected readonly losses = computed(() => {
    const roles = this.roles();
    return [
      ...(roles.includes('STUDENT') ? ['student'] : []),
      ...(roles.includes('PARENT') ? ['parent'] : []),
      ...(roles.includes('ASSISTANT') ? ['team'] : []),
      'out',
      'erased',
      'kept',
    ];
  });

  protected cancel(): void {
    this.form.reset();
    this.state.error.set(null);
    this.open.set(false);
  }

  protected async submit(): Promise<void> {
    let closed = '';
    const ok = await this.state.submit(
      async () => (closed = await this.auth.closeAccount(this.form.getRawValue().password)),
    );
    if (!ok) return;
    this.notifications.reset();
    await this.router.navigate(['/auth/login'], { queryParams: { closed }, replaceUrl: true });
  }
}
