import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { parseIdentifier, type WeekMessageSettings } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { OtpInput } from '../../shared/ui/otp-input';
import { FormState, required } from '../auth/form-helpers';
import { FamilyApi } from './family.api';

const phone: ValidatorFn = (c) =>
  !c.value || parseIdentifier(String(c.value))?.kind === 'phone' ? null : { code: 'INVALID_PHONE' };

/**
 * The weekly summary on WhatsApp (M6.3), on the parent's home: off until they turn it on. An
 * account without a confirmed phone adds one here first. Shows nothing while Lernova cannot
 * send it yet.
 */
@Component({
  selector: 'app-week-messages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, Alert, Button, FormField, OtpInput],
  host: { class: 'block' },
  template: `
    @if (settings(); as s) {
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <div class="flex flex-col gap-0.5">
          <h2 class="m-0 text-heading font-semibold">{{ 'family.whatsapp.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'family.whatsapp.body' | transloco }}</p>
        </div>
        @if (error(); as e) {
          <app-alert>{{ e | transloco }}</app-alert>
        }
        @if (s.on) {
          <p role="status" class="m-0 text-caption text-positive">
            {{ 'family.whatsapp.on' | transloco }}
            <bdi dir="ltr" class="num font-medium">{{ s.phone }}</bdi>
          </p>
          <button
            appButton
            type="button"
            size="sm"
            variant="outline"
            class="self-start"
            [loading]="busy()"
            (click)="set(false)"
          >
            {{ 'family.whatsapp.stop' | transloco }}
          </button>
        } @else if (s.phone) {
          <p class="m-0 text-caption">
            {{ 'family.whatsapp.to' | transloco }}
            <bdi dir="ltr" class="num font-medium">{{ s.phone }}</bdi>
          </p>
          <button
            appButton
            type="button"
            size="sm"
            variant="ink"
            class="self-start"
            [loading]="busy()"
            (click)="set(true)"
          >
            {{ 'family.whatsapp.start' | transloco }}
          </button>
        } @else if (verificationId()) {
          <form
            [formGroup]="codeForm"
            (ngSubmit)="confirm()"
            class="flex flex-col gap-3"
            [class.lx-shake]="codeState.shake()"
            novalidate
          >
            @if (codeState.error(); as e) {
              <app-alert>{{ e.messageKey | transloco }}</app-alert>
            }
            <p class="m-0 text-caption">
              {{ 'family.whatsapp.codeSent' | transloco }}
              <bdi dir="ltr" class="num font-medium">{{ phoneForm.value.phone }}</bdi>
            </p>
            <app-otp-input
              formControlName="code"
              inputId="week-code"
              [label]="'family.whatsapp.code' | transloco"
              [invalid]="!!codeState.error()"
            />
            <div class="flex items-center gap-2">
              <button appButton type="submit" size="sm" variant="ink" [loading]="codeState.busy()">
                {{ 'family.whatsapp.confirm' | transloco }}
              </button>
              <button
                appButton
                type="button"
                size="sm"
                variant="ghost"
                (click)="verificationId.set(null)"
              >
                {{ 'family.whatsapp.otherPhone' | transloco }}
              </button>
            </div>
          </form>
        } @else {
          <form
            [formGroup]="phoneForm"
            (ngSubmit)="sendCode()"
            class="flex flex-col gap-3"
            [class.lx-shake]="phoneState.shake()"
            novalidate
          >
            @if (phoneState.error(); as e) {
              <app-alert>{{ e.messageKey | transloco }}</app-alert>
            }
            <app-field
              for="week-phone"
              [label]="'family.whatsapp.phone' | transloco"
              [hint]="'family.whatsapp.phoneHint' | transloco"
              [error]="phoneState.field('phone')"
            >
              <input
                id="week-phone"
                class="lx-input num"
                formControlName="phone"
                dir="ltr"
                type="tel"
                autocomplete="tel"
                placeholder="01012345678"
                [attr.aria-invalid]="!!phoneState.field('phone')"
              />
            </app-field>
            <button
              appButton
              type="submit"
              size="sm"
              variant="ink"
              class="self-start"
              [loading]="phoneState.busy()"
            >
              {{ 'family.whatsapp.sendCode' | transloco }}
            </button>
          </form>
        }
      </section>
    }
  `,
})
export class WeekMessages implements OnInit {
  private readonly api = inject(FamilyApi);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly settings = signal<WeekMessageSettings | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly verificationId = signal<string | null>(null);

  protected readonly phoneForm = this.fb.group({ phone: ['', [required, phone]] });
  protected readonly phoneState = new FormState(this.phoneForm);
  protected readonly codeForm = this.fb.group({ code: ['', [required]] });
  protected readonly codeState = new FormState(this.codeForm);

  ngOnInit(): void {
    // An extra on the page: when it cannot be read, the children are still there.
    void this.api.weekMessages().then(
      (s) => this.settings.set(s.available || s.on ? s : null),
      () => undefined,
    );
  }

  protected async set(on: boolean): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      this.settings.set(await this.api.setWeekMessages(on));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }

  protected async sendCode(): Promise<void> {
    await this.phoneState.submit(async () => {
      this.verificationId.set(await this.api.addPhone(this.phoneForm.getRawValue().phone));
      this.codeForm.reset();
    });
  }

  /** The phone was added to get the messages, so confirming it turns them on. */
  protected async confirm(): Promise<void> {
    const id = this.verificationId();
    if (!id) return;
    const ok = await this.codeState.submit(async () => {
      const added = await this.api.confirmPhone(id, this.codeForm.getRawValue().code);
      this.settings.update((s) => s && { ...s, phone: added });
    });
    if (ok) await this.set(true);
  }
}
