import { HttpClient, httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type CenterApplication,
  GOVERNORATES,
  type Governorate,
  type SlugAvailability,
  slugSchema,
  suggestSlug,
  normalizeEgyptianMobile,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, distinctUntilChanged, firstValueFrom } from 'rxjs';
import { API, toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FormState, minLength, required } from '../auth/form-helpers';

const slug: ValidatorFn = (c) => {
  if (!c.value) return null;
  const result = slugSchema.safeParse(c.value);
  return result.success ? null : { code: result.error.issues[0]?.message ?? 'INVALID_SLUG' };
};

const optionalPhone: ValidatorFn = (c) =>
  !c.value || normalizeEgyptianMobile(String(c.value)) ? null : { code: 'INVALID_PHONE' };

/** Whose application the page holds (route data `kind`): a teacher's, or a center's (M5.1). */
type Kind = 'TEACHER' | 'CENTER';

/**
 * A teacher's or a center's workspace application (M0.4, M5.1): the form, then its review status.
 * Once the platform team approves it, the owner lands in the workspace console. A center gives
 * its governorate and a phone number.
 */
@Component({
  selector: 'app-teacher-application-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="mx-auto flex max-w-[640px] flex-col gap-5">
      <h1 class="m-0 text-title font-semibold">{{ t('title') | transloco }}</h1>

      @if (application.isLoading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (application.error()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="loadError()" (retry)="application.reload()" />
        </section>
      } @else {
        @if (current(); as app) {
          @if (!editing()) {
            <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
              <div class="flex items-start gap-3">
                <span
                  class="flex size-10 flex-none items-center justify-center rounded-full"
                  [class]="
                    app.workspace.status === 'PENDING_APPROVAL'
                      ? 'bg-ink text-on-ink'
                      : 'bg-accent text-on-accent'
                  "
                >
                  <app-icon
                    [name]="app.workspace.status === 'PENDING_APPROVAL' ? 'clock' : 'alert'"
                    [size]="18"
                  />
                </span>
                <div class="flex flex-col gap-1">
                  @switch (app.workspace.status) {
                    @case ('PENDING_APPROVAL') {
                      <h2 class="m-0 text-heading font-semibold">
                        {{ 'teacher.pendingTitle' | transloco }}
                      </h2>
                      <p class="num m-0 text-caption text-muted">
                        {{
                          'teacher.pendingBody' | transloco: { date: (app.submittedAt | lxDate) }
                        }}
                      </p>
                    }
                    @case ('REJECTED') {
                      <h2 class="m-0 text-heading font-semibold">
                        {{ 'teacher.rejectedTitle' | transloco }}
                      </h2>
                      @if (app.workspace.rejectionReason) {
                        <p class="m-0 text-caption">
                          {{
                            'teacher.rejectedReason'
                              | transloco: { reason: app.workspace.rejectionReason }
                          }}
                        </p>
                      }
                      <p class="m-0 text-caption text-muted">
                        {{ 'teacher.rejectedBody' | transloco }}
                      </p>
                    }
                    @case ('SUSPENDED') {
                      <h2 class="m-0 text-heading font-semibold">
                        {{ 'teacher.suspendedTitle' | transloco }}
                      </h2>
                      <p class="m-0 text-caption text-muted">
                        {{ 'teacher.suspendedBody' | transloco }}
                      </p>
                    }
                  }
                </div>
              </div>
              <dl class="m-0 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ t('workspaceName') | transloco }}</dt>
                  <dd class="m-0 truncate font-medium">
                    <bdi>{{ app.workspace.name }}</bdi>
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-caption text-muted">{{ 'teacher.slug' | transloco }}</dt>
                  <dd class="m-0 font-medium">
                    <bdi dir="ltr">/t/{{ app.workspace.slug }}</bdi>
                  </dd>
                </div>
                @if (app.governorate) {
                  <div
                    class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-3"
                  >
                    <dt class="text-caption text-muted">{{ 'center.governorate' | transloco }}</dt>
                    <dd class="m-0 font-medium">{{ governorateName(app.governorate) }}</dd>
                  </div>
                }
              </dl>
              @if (app.workspace.status !== 'SUSPENDED') {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  class="self-start"
                  (click)="startEdit(app)"
                >
                  {{ 'teacher.edit' | transloco }}
                </button>
              }
            </section>
          }
        }

        @if (!current() || editing()) {
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <p class="m-0 text-caption text-muted">{{ t('subtitle') | transloco }}</p>
            @if (state.error(); as error) {
              <app-alert>{{ error.messageKey | transloco }}</app-alert>
            }
            <form
              [formGroup]="form"
              (ngSubmit)="submit()"
              class="flex flex-col gap-4"
              [class.lx-shake]="state.shake()"
              novalidate
            >
              <app-field
                for="workspaceName"
                [label]="t('workspaceName') | transloco"
                [hint]="t('workspaceNameHint') | transloco"
                [error]="state.field('workspaceName')"
              >
                <input
                  class="lx-input"
                  id="workspaceName"
                  formControlName="workspaceName"
                  [attr.aria-invalid]="!!state.field('workspaceName')"
                />
              </app-field>

              <app-field
                for="slug"
                [label]="'teacher.slug' | transloco"
                [hint]="'teacher.slugHint' | transloco"
                [error]="state.field('slug') ?? slugTaken()"
              >
                <div dir="ltr" class="lx-input flex items-center gap-1 ps-3.5 pe-0">
                  <span class="text-caption text-muted">lernova.app/t/</span>
                  <input
                    id="slug"
                    formControlName="slug"
                    [attr.aria-invalid]="!!(state.field('slug') ?? slugTaken())"
                    class="h-full min-w-0 flex-1 border-0 bg-transparent p-0 pe-3.5 text-fg outline-none"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                  />
                </div>
                @if (slugOk()) {
                  <span
                    class="flex animate-[lx-rise_300ms_var(--ease-lx)] items-center gap-1.5 text-caption text-positive"
                  >
                    <app-icon name="check" [size]="14" [stroke]="2.2" />{{
                      'teacher.slugAvailable' | transloco
                    }}
                  </span>
                }
              </app-field>

              @if (kind() === 'CENTER') {
                <app-field
                  for="governorate"
                  [label]="'center.governorate' | transloco"
                  [error]="state.field('governorate')"
                >
                  <select
                    class="lx-input"
                    id="governorate"
                    formControlName="governorate"
                    [attr.aria-invalid]="!!state.field('governorate')"
                  >
                    <option value="" disabled>{{ 'center.governoratePick' | transloco }}</option>
                    @for (g of governorates; track g.code) {
                      <option [value]="g.code">{{ governorateName(g.code) }}</option>
                    }
                  </select>
                </app-field>
              }

              <app-field
                for="phone"
                [label]="'teacher.phone' | transloco"
                [optional]="kind() === 'TEACHER'"
                [hint]="t('phoneHint') | transloco"
                [error]="state.field('phone')"
              >
                <input
                  class="lx-input"
                  id="phone"
                  formControlName="phone"
                  inputmode="tel"
                  dir="ltr"
                  autocomplete="tel"
                  [attr.aria-invalid]="!!state.field('phone')"
                />
              </app-field>

              <div class="flex flex-wrap gap-2">
                <button appButton type="submit" variant="accent" [loading]="state.busy()">
                  {{
                    (current()
                      ? current()!.workspace.status === 'REJECTED'
                        ? 'teacher.resubmit'
                        : 'teacher.update'
                      : 'teacher.submit'
                    ) | transloco
                  }}
                </button>
                @if (editing()) {
                  <button appButton type="button" variant="ghost" (click)="editing.set(false)">
                    {{ 'common.cancel' | transloco }}
                  </button>
                }
              </div>
            </form>
          </section>
          @if (!current()) {
            <p class="m-0 text-center text-caption text-muted">
              {{ t('other') | transloco }}
              <a
                [routerLink]="kind() === 'CENTER' ? '/teacher' : '/center'"
                class="font-medium text-fg"
                >{{ t('otherLink') | transloco }}</a
              >
            </p>
          }
        }
      }
    </div>
  `,
})
export class TeacherApplicationPage {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly language = inject(LanguageService);

  protected readonly kind = signal<Kind>(
    inject(ActivatedRoute).snapshot.data['kind'] === 'CENTER' ? 'CENTER' : 'TEACHER',
  );
  private readonly endpoint = `${API}/${this.kind() === 'CENTER' ? 'center' : 'teacher'}-application`;
  protected readonly governorates = GOVERNORATES;

  protected readonly application = httpResource<{ data: CenterApplication | null }>(
    () => this.endpoint,
  );
  protected readonly current = computed(() => this.application.value()?.data ?? null);
  protected readonly loadError = computed(() => toApiError(this.application.error()).messageKey);
  protected readonly editing = signal(false);

  protected readonly form = inject(NonNullableFormBuilder).group({
    workspaceName: ['', [required, minLength(3)]],
    slug: ['', [required, slug]],
    phone: ['', this.kind() === 'CENTER' ? [required, optionalPhone] : [optionalPhone]],
    governorate: ['', this.kind() === 'CENTER' ? [required] : []],
  });
  protected readonly state = new FormState(this.form);

  private readonly slugValue = toSignal(
    this.form.controls.slug.valueChanges.pipe(debounceTime(400), distinctUntilChanged()),
    { initialValue: '' },
  );
  private readonly availability = httpResource<{ data: SlugAvailability }>(() => {
    const value = this.slugValue();
    if (!value || !slugSchema.safeParse(value).success) return undefined;
    return {
      url: `${API}/workspaces/slug-availability`,
      params: { slug: value, type: this.kind() },
    };
  });
  protected readonly slugOk = computed(() => {
    const result = this.availability.value()?.data;
    return (
      !!result &&
      result.available &&
      result.slug === this.form.controls.slug.value.trim().toLowerCase()
    );
  });
  protected readonly slugTaken = computed(() => {
    const result = this.availability.value()?.data;
    return result && !result.available ? (result.reason ?? 'TAKEN') : null;
  });

  private slugEdited = false;

  constructor() {
    // Suggest the page address from a name typed in Latin letters, until the user edits it.
    this.form.controls.workspaceName.valueChanges.subscribe((name) => {
      if (!this.slugEdited && !this.current()) this.form.controls.slug.setValue(suggestSlug(name));
    });
    this.form.controls.slug.valueChanges.subscribe(() => {
      if (this.form.controls.slug.dirty) this.slugEdited = true;
    });
    // An approved application means the workspace is live: go to the console.
    effect(() => {
      const app = this.current();
      if (app?.workspace.status === 'ACTIVE') void this.router.navigate(['/w', app.workspace.slug]);
    });
  }

  /** The key for this kind of application: centers have their own wording where it differs. */
  protected t(key: string): string {
    return `${this.kind() === 'CENTER' ? 'center' : 'teacher'}.${key}`;
  }

  protected governorateName(code: Governorate): string {
    const g = GOVERNORATES.find((x) => x.code === code);
    return g ? (this.language.lang() === 'ar' ? g.ar : g.en) : code;
  }

  protected startEdit(app: CenterApplication): void {
    this.form.setValue({
      workspaceName: app.workspace.name,
      slug: app.workspace.slug,
      phone: app.contactPhone ?? '',
      governorate: app.governorate ?? '',
    });
    this.slugEdited = true;
    this.editing.set(true);
  }

  protected async submit(): Promise<void> {
    if (this.slugTaken()) return;
    const { workspaceName, slug: slugValue, phone, governorate } = this.form.getRawValue();
    const body = {
      workspaceName,
      slug: slugValue,
      ...(phone ? { phone } : {}),
      ...(this.kind() === 'CENTER' ? { governorate } : {}),
    };
    const ok = await this.state.submit(() =>
      firstValueFrom(
        this.current() ? this.http.patch(this.endpoint, body) : this.http.post(this.endpoint, body),
      ),
    );
    if (ok) {
      this.editing.set(false);
      this.application.reload();
    }
  }
}
