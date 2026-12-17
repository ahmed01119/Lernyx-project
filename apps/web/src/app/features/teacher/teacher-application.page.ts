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
import { Router } from '@angular/router';
import {
  type SlugAvailability,
  slugSchema,
  suggestSlug,
  type TeacherApplication,
  normalizeEgyptianMobile,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, distinctUntilChanged, firstValueFrom } from 'rxjs';
import { API, toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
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

/**
 * A teacher's workspace application (M0.4 API): the form, then its review status. Once the
 * platform team approves it, the teacher lands in the workspace console.
 */
@Component({
  selector: 'app-teacher-application-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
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
      <h1 class="m-0 text-title font-semibold">{{ 'teacher.title' | transloco }}</h1>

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
                  <dt class="text-caption text-muted">{{ 'teacher.workspaceName' | transloco }}</dt>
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
            <p class="m-0 text-caption text-muted">{{ 'teacher.subtitle' | transloco }}</p>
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
                [label]="'teacher.workspaceName' | transloco"
                [hint]="'teacher.workspaceNameHint' | transloco"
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
                  <span class="text-caption text-muted">lernyx.app/t/</span>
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

              <app-field
                for="phone"
                [label]="'teacher.phone' | transloco"
                [optional]="true"
                [hint]="'teacher.phoneHint' | transloco"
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
        }
      }
    </div>
  `,
})
export class TeacherApplicationPage {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  protected readonly application = httpResource<{ data: TeacherApplication | null }>(
    () => `${API}/teacher-application`,
  );
  protected readonly current = computed(() => this.application.value()?.data ?? null);
  protected readonly loadError = computed(() => toApiError(this.application.error()).messageKey);
  protected readonly editing = signal(false);

  protected readonly form = inject(NonNullableFormBuilder).group({
    workspaceName: ['', [required, minLength(3)]],
    slug: ['', [required, slug]],
    phone: ['', [optionalPhone]],
  });
  protected readonly state = new FormState(this.form);

  private readonly slugValue = toSignal(
    this.form.controls.slug.valueChanges.pipe(debounceTime(400), distinctUntilChanged()),
    { initialValue: '' },
  );
  private readonly availability = httpResource<{ data: SlugAvailability }>(() => {
    const value = this.slugValue();
    if (!value || !slugSchema.safeParse(value).success) return undefined;
    return { url: `${API}/workspaces/slug-availability`, params: { slug: value } };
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

  protected startEdit(app: TeacherApplication): void {
    this.form.setValue({
      workspaceName: app.workspace.name,
      slug: app.workspace.slug,
      phone: app.contactPhone ?? '',
    });
    this.slugEdited = true;
    this.editing.set(true);
  }

  protected async submit(): Promise<void> {
    if (this.slugTaken()) return;
    const { workspaceName, slug: slugValue, phone } = this.form.getRawValue();
    const body = { workspaceName, slug: slugValue, ...(phone ? { phone } : {}) };
    const ok = await this.state.submit(() =>
      firstValueFrom(
        this.current()
          ? this.http.patch(`${API}/teacher-application`, body)
          : this.http.post(`${API}/teacher-application`, body),
      ),
    );
    if (ok) {
      this.editing.set(false);
      this.application.reload();
    }
  }
}
