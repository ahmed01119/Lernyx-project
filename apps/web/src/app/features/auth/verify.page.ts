import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Landing } from '../../core/auth/guards';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { OtpInput } from '../../shared/ui/otp-input';
import { EmptyState } from '../../shared/ui/states';
import { FormState, required } from './form-helpers';
import { DONE_PAUSE_MS } from './login.page';

/** Resend wait shown by the countdown ring (the API's own wait decides; this only draws it). */
const RESEND_WINDOW_S = 60;

/** OTP step of sign-up and sign-in on a new device (section 10.1). */
@Component({
  selector: 'app-verify-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    Alert,
    Button,
    Icon,
    OtpInput,
    EmptyState,
  ],
  template: `
    @if (pending(); as p) {
      <div class="lx-rise flex flex-col items-center text-center" style="--i: 1">
        <span
          class="relative mb-4 flex size-14 items-center justify-center rounded-full bg-ink text-on-ink"
        >
          <span
            class="absolute inset-0 animate-ping rounded-full bg-ink opacity-10 [animation-iteration-count:2]"
          ></span>
          <app-icon [name]="p.challenge.channel === 'EMAIL' ? 'inbox' : 'phone'" [size]="22" />
        </span>
        <h1 class="m-0 text-kpi font-semibold">{{ 'auth.verify.title' | transloco }}</h1>
        <p class="mt-1 mb-0 text-caption text-muted">
          {{
            'auth.verify.sentTo'
              | transloco: { channel: ('auth.verify.channel.' + p.challenge.channel | transloco) }
          }}
        </p>
        <bdi dir="ltr" class="num mt-0.5 font-semibold text-fg">{{ p.challenge.destination }}</bdi>
        @if (p.reason === 'NEW_DEVICE') {
          <p class="mt-2 mb-0 text-caption text-muted">{{ 'auth.verify.newDevice' | transloco }}</p>
        }
      </div>

      <div class="mt-6 flex flex-col gap-4">
        @if (state.error(); as error) {
          <app-alert>{{ error.messageKey | transloco }}</app-alert>
        }
        @if (expired()) {
          <app-alert>{{ 'auth.verify.expired' | transloco }}</app-alert>
        } @else if (resent()) {
          <app-alert tone="success">{{ 'auth.verify.resent' | transloco }}</app-alert>
        }

        <form [formGroup]="form" (ngSubmit)="submit()" class="flex flex-col gap-5" novalidate>
          <app-otp-input
            class="lx-rise"
            style="--i: 2"
            formControlName="code"
            inputId="code"
            [label]="'auth.verify.code' | transloco"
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
            {{ 'auth.verify.submit' | transloco }}
          </button>
          @if (!expired()) {
            <p class="num m-0 -mt-2 text-center text-caption text-muted" aria-live="off">
              {{ 'auth.verify.validFor' | transloco: { time: validFor() } }}
            </p>
          }
        </form>

        <div class="lx-rise flex items-center justify-between gap-3 text-caption" style="--i: 4">
          @if (secondsLeft() > 0 && !expired()) {
            <span class="flex items-center gap-2 text-muted">
              <svg width="18" height="18" viewBox="0 0 20 20" class="-rotate-90" aria-hidden="true">
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  fill="none"
                  stroke="var(--lx-track)"
                  stroke-width="2.5"
                />
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  fill="none"
                  stroke="var(--lx-ink)"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  pathLength="1"
                  stroke-dasharray="1"
                  [attr.stroke-dashoffset]="1 - secondsLeft() / window"
                  class="transition-[stroke-dashoffset] duration-1000 ease-linear"
                />
              </svg>
              <span class="num">{{
                'auth.verify.resendIn' | transloco: { seconds: secondsLeft() }
              }}</span>
            </span>
          } @else {
            <button
              type="button"
              (click)="resend()"
              [disabled]="resending()"
              class="animate-[lx-pop_260ms_var(--ease-lx)] border-0 bg-transparent p-0 text-caption font-semibold text-accent-text hover:underline"
            >
              {{ 'auth.verify.resend' | transloco }}
            </button>
          }
          <a
            routerLink="/auth/login"
            [queryParams]="{ next: next() ?? null }"
            (click)="auth.setPending(null)"
            class="text-muted hover:text-fg"
          >
            {{ 'auth.verify.useAnother' | transloco }}
          </a>
        </div>
      </div>
    } @else {
      <app-empty-state icon="clock" [title]="'auth.verify.noChallenge' | transloco">
        <a routerLink="/auth/login" class="text-caption font-medium text-fg">{{
          'auth.forgot.backToLogin' | transloco
        }}</a>
      </app-empty-state>
    }
  `,
})
export class VerifyPage {
  protected readonly auth = inject(AuthService);
  private readonly landing = inject(Landing);

  readonly next = input<string>();

  protected readonly pending = computed(() => {
    const p = this.auth.pending();
    return p?.purpose === 'signin' ? p : null;
  });

  protected readonly form = inject(NonNullableFormBuilder).group({ code: ['', [required]] });
  protected readonly state = new FormState(this.form);
  protected readonly resent = signal(false);
  protected readonly resending = signal(false);
  protected readonly done = signal(false);
  protected readonly window = RESEND_WINDOW_S;

  private readonly now = signal(Date.now());
  protected readonly secondsLeft = computed(() => {
    const at = this.pending()?.challenge.resendAvailableAt;
    return at ? Math.max(0, Math.ceil((Date.parse(at) - this.now()) / 1000)) : 0;
  });

  /** Seconds until the code stops working (5 minutes from when it was sent). */
  private readonly secondsValid = computed(() => {
    const at = this.pending()?.challenge.expiresAt;
    return at ? Math.max(0, Math.ceil((Date.parse(at) - this.now()) / 1000)) : 0;
  });
  protected readonly expired = computed(() => !!this.pending() && this.secondsValid() === 0);
  protected readonly validFor = computed(() => {
    const s = this.secondsValid();
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    // Submit as soon as the last digit is typed. The form's own changes, not the field's: those
    // come before the form counts as filled in, and a code pasted whole would be turned away.
    this.form.valueChanges.subscribe(({ code }) => {
      if (code?.length === 6) void this.submit();
    });
  }

  protected async submit(): Promise<void> {
    if (this.form.controls.code.value.length !== 6 || this.state.busy()) return;
    // An old code would only come back as expired; the page already says so.
    if (this.expired()) {
      this.form.controls.code.setValue('', { emitEvent: false });
      return;
    }
    this.resent.set(false);
    const ok = await this.state.submit(() => this.auth.verify(this.form.controls.code.value));
    if (!ok) {
      this.form.controls.code.setValue('', { emitEvent: false });
      return;
    }
    this.done.set(true);
    await new Promise((r) => setTimeout(r, DONE_PAUSE_MS));
    await this.landing.go(this.next());
  }

  protected async resend(): Promise<void> {
    this.resending.set(true);
    this.state.error.set(null);
    try {
      await this.auth.resend();
      this.resent.set(true);
    } catch (e) {
      this.state.error.set(toApiError(e));
    } finally {
      this.resending.set(false);
    }
  }
}
