import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Landing } from '../../core/auth/guards';
import { OPERATOR } from '../../core/operator';
import { NATIVE_APP } from '../../core/native/native-app';
import { PlatformContext } from '../../core/platform/platform-context';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { PasswordField } from '../../shared/ui/password-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import {
  email,
  FormState,
  identifier,
  minLength,
  mustBeTrue,
  password,
  required,
} from './form-helpers';
import { LegalSheet } from '../legal/legal-sheet';
import type { LegalDocument } from '../legal/legal.texts';
import { DONE_PAUSE_MS } from './login.page';

type AccountType = 'STUDENT' | 'PARENT' | 'TEACHER';

@Component({
  selector: 'app-register-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    PasswordField,
    Segmented,
    LegalSheet,
  ],
  template: `
    <div class="lx-rise" style="--i: 1">
      <p class="m-0 text-caption font-medium text-accent-text">
        {{ 'auth.register.step' | transloco }}
      </p>
      <h1 class="m-0 mt-1 text-kpi font-semibold">{{ 'auth.register.title' | transloco }}</h1>
      <!-- For teachers the subtitle says how their sign-up works, in place of a separate note. -->
      <p class="mt-1 mb-5 min-h-[1.5em] text-caption text-muted" aria-live="polite">
        @if (accountType() === 'TEACHER') {
          <span class="block animate-[lx-rise_300ms_var(--ease-lx)]">{{
            'auth.register.teacherNote' | transloco
          }}</span>
        } @else if (accountType() === 'PARENT') {
          <span class="block animate-[lx-rise_300ms_var(--ease-lx)]">{{
            'auth.register.parentNote' | transloco
          }}</span>
        } @else if (platform.brand(); as b) {
          <span class="block">{{
            'auth.register.platformSubtitle' | transloco: { name: b.name }
          }}</span>
        } @else {
          <span class="block animate-[lx-rise_300ms_var(--ease-lx)]">{{
            'auth.register.subtitle' | transloco
          }}</span>
        }
      </p>
    </div>

    @if (state.error(); as error) {
      <app-alert class="mb-4">{{ error.messageKey | transloco }}</app-alert>
    }

    <form
      [formGroup]="form"
      (ngSubmit)="submit()"
      class="flex flex-col gap-3.5"
      [class.lx-shake]="state.shake()"
      novalidate
    >
      <!-- A teacher's platform signs up its students only (M2.5b). -->
      @if (!platform.brand()) {
        <div class="lx-rise" style="--i: 2">
          <app-segmented
            [options]="types()"
            [label]="'auth.register.accountType' | transloco"
            [value]="accountType()"
            (valueChange)="form.controls.accountType.setValue($event)"
          />
        </div>
      }

      <app-field
        class="lx-rise"
        style="--i: 3"
        for="fullName"
        [label]="'auth.register.fullName' | transloco"
        [error]="state.field('fullName')"
      >
        <input
          id="fullName"
          class="lx-input"
          formControlName="fullName"
          autocomplete="name"
          [attr.aria-invalid]="!!state.field('fullName')"
        />
      </app-field>

      <app-field
        class="lx-rise"
        style="--i: 4"
        for="identifier"
        [label]="
          (accountType() === 'TEACHER'
            ? 'auth.register.identifierTeacher'
            : 'auth.register.identifierStudent'
          ) | transloco
        "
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
        style="--i: 5"
        for="password"
        [label]="'auth.register.password' | transloco"
        [hint]="form.controls.password.value ? '' : ('auth.register.passwordHint' | transloco)"
        [error]="state.field('password')"
      >
        <app-password-field
          inputId="password"
          formControlName="password"
          autocomplete="new-password"
          [meter]="true"
          [invalid]="!!state.field('password')"
        />
      </app-field>

      <div class="lx-rise flex flex-col gap-1.5" style="--i: 6">
        <div class="flex items-start gap-2.5 text-caption">
          <input
            id="terms"
            type="checkbox"
            class="lx-checkbox mt-px"
            formControlName="acceptTerms"
            [attr.aria-invalid]="!!state.field('acceptTerms')"
          />
          @if (published) {
            <!-- The links are outside the label: pressing one does not tick the box. -->
            <span>
              <label for="terms" class="cursor-pointer">{{
                'auth.register.accept' | transloco
              }}</label>&ngsp;
              <button type="button" [class]="link" (click)="reading.set('terms')">
                {{ 'legal.terms' | transloco }}
              </button>
              {{ 'auth.register.and' | transloco
              }}<button type="button" [class]="link" (click)="reading.set('privacy')">
                {{ 'legal.privacy' | transloco }}
              </button>
            </span>
          } @else {
            <label for="terms" class="cursor-pointer">{{
              'auth.register.terms' | transloco
            }}</label>
          }
        </div>
        @if (state.field('acceptTerms'); as code) {
          <span class="text-caption text-accent-text">{{ 'fields.' + code | transloco }}</span>
        }
      </div>

      <button
        appButton
        type="submit"
        variant="accent"
        [block]="true"
        [loading]="state.busy()"
        [done]="done()"
        class="lx-rise"
        style="--i: 7"
      >
        {{ 'auth.register.submit' | transloco }}
      </button>
    </form>

    <p class="lx-rise mt-5 mb-0 text-center text-caption text-muted" style="--i: 8">
      {{ 'auth.register.haveAccount' | transloco }}
      <a
        routerLink="/auth/login"
        [queryParams]="{ next: next() ?? null }"
        class="font-semibold text-fg underline-offset-4 hover:underline"
        >{{ 'auth.register.login' | transloco }}</a
      >
    </p>
    @if (reading(); as document) {
      @defer {
        <app-legal-sheet [document]="document" (closed)="reading.set(null)" />
      }
    }
  `,
})
export class RegisterPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly landing = inject(Landing);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly platform = inject(PlatformContext);
  private readonly native = inject(NATIVE_APP);

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    accountType: this.fb.control<AccountType>('STUDENT'),
    fullName: ['', [required, minLength(3)]],
    identifier: ['', [required, identifier]],
    password: ['', [required, password]],
    acceptTerms: [false, [mustBeTrue]],
  });
  protected readonly state = new FormState(this.form);
  protected readonly done = signal(false);
  protected readonly published = inject(OPERATOR) !== null;
  /** The terms or the privacy policy, open over the form. */
  protected readonly reading = signal<LegalDocument | null>(null);
  protected readonly link =
    'inline cursor-pointer border-0 bg-transparent p-0 font-medium text-fg underline underline-offset-4';

  protected readonly accountType = toSignal(this.form.controls.accountType.valueChanges, {
    initialValue: this.form.controls.accountType.value,
  });

  protected readonly types = computed<SegmentOption<AccountType>[]>(() => {
    this.language.lang();
    return [
      { value: 'STUDENT', label: this.transloco.translate('auth.register.student') },
      { value: 'PARENT', label: this.transloco.translate('auth.register.parent') },
      // The phone app is for students and parents (D124).
      ...(this.native
        ? []
        : ([
            { value: 'TEACHER', label: this.transloco.translate('auth.register.teacher') },
          ] as const)),
    ];
  });

  /** `?type=teacher` (from the landing page) opens the form on the teacher tab, `parent` on the parent's. */
  readonly type = input<string>();
  /** Where to go after signing up, e.g. the redeem page with a card's code (M2.2b). */
  readonly next = input<string>();

  ngOnInit(): void {
    if (this.platform.brand()) return;
    if (this.type() === 'teacher') this.form.controls.accountType.setValue('TEACHER');
    if (this.type() === 'parent') this.form.controls.accountType.setValue('PARENT');
  }

  constructor() {
    // Teachers sign up with an email (D65).
    this.form.controls.accountType.valueChanges.subscribe((type) => {
      const control = this.form.controls.identifier;
      control.setValidators(type === 'TEACHER' ? [required, email] : [required, identifier]);
      control.updateValueAndValidity();
    });
  }

  protected async submit(): Promise<void> {
    const { fullName, identifier: id, password: pass, accountType } = this.form.getRawValue();
    const input = { fullName, identifier: id, password: pass, accountType };
    let status: string | undefined;
    const ok = await this.state.submit(async () => (status = await this.auth.register(input)));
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
