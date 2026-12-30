import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { FAMILY_LIMITS, type FamilyPerson, normalizeCode } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FormState, required } from '../auth/form-helpers';
import { FamilyApi } from './family.api';
import { WeekMessages } from './week-messages';

const parentCode: ValidatorFn = (c) =>
  !c.value || normalizeCode(String(c.value), FAMILY_LIMITS.codeLength)
    ? null
    : { code: 'INVALID_PARENT_CODE' };

/** The parent's home, /family (M6.1): the children they follow, and adding one by their code. */
@Component({
  selector: 'app-children-page',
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
    EmptyState,
    ErrorState,
    SkeletonRows,
    WeekMessages,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'family.children.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'family.children.subtitle' | transloco }}</p>
        </div>
        <a
          routerLink="/family/complaints"
          class="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium text-muted no-underline ring-1 ring-line hover:text-fg"
        >
          <app-icon name="flag" [size]="16" />{{ 'complaints.title' | transloco }}
        </a>
      </div>

      <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section class="flex flex-col gap-2 rounded-card bg-card p-5 shadow-card">
          @if (loadError(); as e) {
            <app-error-state [messageKey]="e" (retry)="load()" />
          } @else if (children(); as list) {
            @for (c of list; track c.id) {
              <a
                [routerLink]="['/family', c.id]"
                class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
              >
                <span
                  class="flex size-9 flex-none items-center justify-center rounded-full bg-card"
                >
                  <app-icon name="user" [size]="16" />
                </span>
                <span class="flex min-w-0 flex-1 flex-col leading-snug">
                  <span class="truncate font-medium"
                    ><bdi>{{ c.name }}</bdi></span
                  >
                  <span class="num text-caption text-muted">{{
                    'family.since' | transloco: { date: (c.since | lxDate) }
                  }}</span>
                </span>
                <span class="text-caption font-medium">{{
                  'family.children.open' | transloco
                }}</span>
              </a>
            } @empty {
              <app-empty-state
                icon="users"
                [title]="'family.children.none' | transloco"
                [body]="'family.children.noneBody' | transloco"
              />
            }
          } @else {
            <app-skeleton-rows [rows]="3" />
          }
        </section>

        <div class="flex flex-col gap-5">
          <form
            [formGroup]="form"
            (ngSubmit)="add()"
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
            [class.lx-shake]="state.shake()"
            novalidate
          >
            <h2 class="m-0 text-heading font-semibold">{{ 'family.children.add' | transloco }}</h2>
            @if (state.error(); as e) {
              <app-alert>{{ e.messageKey | transloco }}</app-alert>
            }
            <app-field
              for="parent-code"
              [label]="'family.children.code' | transloco"
              [hint]="'family.children.codeHint' | transloco"
              [error]="state.field('code')"
            >
              <input
                id="parent-code"
                class="lx-input num text-center font-semibold tracking-[0.12em]"
                formControlName="code"
                dir="ltr"
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                placeholder="XXXX-XXXX"
                maxlength="24"
                [attr.aria-invalid]="!!state.field('code')"
              />
            </app-field>
            <button
              appButton
              type="submit"
              variant="accent"
              [block]="true"
              [loading]="state.busy()"
            >
              {{ 'family.children.submit' | transloco }}
            </button>
          </form>
          @if (children()?.length) {
            <app-week-messages />
          }
        </div>
      </div>
    </div>
  `,
})
export class ChildrenPage implements OnInit {
  private readonly api = inject(FamilyApi);
  private readonly router = inject(Router);

  protected readonly children = signal<FamilyPerson[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [required, parentCode]],
  });
  protected readonly state = new FormState(this.form);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.children.set(await this.api.children());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async add(): Promise<void> {
    const { code } = this.form.getRawValue();
    let child: FamilyPerson | undefined;
    const ok = await this.state.submit(async () => (child = await this.api.addChild(code)));
    if (ok && child) await this.router.navigate(['/family', child.id]);
  }
}
