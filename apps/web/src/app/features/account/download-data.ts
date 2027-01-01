import { ChangeDetectionStrategy, Component, DOCUMENT, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { NATIVE_APP } from '../../core/native/native-app';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { PasswordField } from '../../shared/ui/password-field';
import { FormState, required } from '../auth/form-helpers';

/** "Download my data" (M12.5, D126): the password, then the file. The phone's browser takes it. */
@Component({
  selector: 'app-download-data',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, PasswordField],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col">
      <h2 class="m-0 text-heading font-semibold">{{ 'account.data.title' | transloco }}</h2>
      <span class="text-caption text-muted">{{ 'account.data.subtitle' | transloco }}</span>
    </div>
    @if (link()) {
      <p class="m-0 text-caption" role="status">
        {{ 'account.data.ready' | transloco }} {{ 'account.data.keep' | transloco }}
      </p>
      <button
        appButton
        type="button"
        size="sm"
        variant="outline"
        class="self-start"
        (click)="fetch()"
      >
        {{ 'account.data.again' | transloco }}
      </button>
    } @else if (!open()) {
      <button
        appButton
        type="button"
        size="sm"
        variant="outline"
        class="self-start"
        (click)="open.set(true)"
      >
        {{ 'account.data.start' | transloco }}
      </button>
    } @else {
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
          for="data-password"
          [label]="'account.data.password' | transloco"
          [error]="state.field('password')"
        >
          <app-password-field
            inputId="data-password"
            formControlName="password"
            [invalid]="!!state.field('password')"
          />
        </app-field>
        <div class="flex flex-wrap items-center gap-2">
          <button appButton type="submit" variant="accent" [loading]="state.busy()">
            {{ 'account.data.submit' | transloco }}
          </button>
          <button appButton type="button" variant="ghost" (click)="cancel()">
            {{ 'common.cancel' | transloco }}
          </button>
        </div>
      </form>
    }
  `,
})
export class DownloadData {
  private readonly auth = inject(AuthService);
  private readonly native = inject(NATIVE_APP);
  private readonly document = inject(DOCUMENT);

  protected readonly open = signal(false);
  protected readonly link = signal('');
  protected readonly form = inject(NonNullableFormBuilder).group({ password: ['', [required]] });
  protected readonly state = new FormState(this.form);

  protected cancel(): void {
    this.form.reset();
    this.state.error.set(null);
    this.open.set(false);
  }

  protected async submit(): Promise<void> {
    const ok = await this.state.submit(async () =>
      this.link.set(await this.auth.myData(this.form.getRawValue().password)),
    );
    if (!ok) return;
    this.form.reset();
    this.fetch();
  }

  /** The server sends it as a file to save, so the page stays where it is. */
  protected fetch(): void {
    if (this.native) {
      void this.native.openOutside(new URL(this.link(), this.native.apiOrigin).href);
      return;
    }
    const a = this.document.createElement('a');
    a.href = this.link();
    a.click();
  }
}
