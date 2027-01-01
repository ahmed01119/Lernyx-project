import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { PLAN_PERIODS, type PlanPeriod, type PlanSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi } from './admin.api';
import { PlanForm, type PlanFormMode } from './plan-form';

/** Which form is open: a new plan, or one plan's details or terms. */
interface Editing {
  planId: string | null;
  mode: PlanFormMode;
}

/**
 * Teacher and center plans for the Super Admin (A4, D25, D27, D96): limits, prices per period, whether new
 * teachers can buy them, and running subscriptions. Changing limits or prices makes a new
 * version; subscriptions already bought keep theirs until they end (W7).
 */
@Component({
  selector: 'app-admin-plans',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    PlanForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'admin.plans.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'admin.plans.subtitle' | transloco }}</p>
        </div>
        @if (plans() && !creating()) {
          <button appButton type="button" variant="accent" (click)="edit(null, 'create')">
            <app-icon name="plus" [size]="17" />{{ 'admin.plans.new' | transloco }}
          </button>
        }
      </div>

      @if (creating()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">
            {{ 'admin.plans.form.title.create' | transloco }}
          </h2>
          <app-plan-form mode="create" (saved)="saved($event, 'create')" (canceled)="close()" />
        </section>
      }

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state (retry)="load()" />
        </section>
      } @else if (sorted(); as list) {
        <ul class="m-0 flex list-none flex-col gap-4 p-0">
          @for (plan of list; track plan.id) {
            <li
              class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
              [attr.data-plan]="plan.code"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-col gap-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="m-0 text-heading font-semibold">
                      <bdi>{{ name(plan) }}</bdi>
                    </h2>
                    <span
                      class="inline-flex items-center rounded-full px-2.5 py-1 text-tag font-medium"
                      [class]="tone(plan)"
                      >{{ 'admin.plans.tag.' + tag(plan) | transloco }}</span
                    >
                    <span
                      class="inline-flex items-center rounded-full bg-row px-2.5 py-1 text-tag font-medium"
                      >{{ 'admin.plans.audience.' + plan.audience | transloco }}</span
                    >
                  </div>
                  <span class="num text-caption text-muted">
                    <bdi dir="ltr">{{ plan.code }}</bdi> ·
                    {{ 'admin.plans.version' | transloco: { version: plan.version } }} ·
                    {{ 'admin.plans.order' | transloco: { order: plan.sortOrder } }}
                  </span>
                </div>
                <span class="num text-caption text-muted">
                  {{ 'admin.plans.running' | transloco: { count: plan.activeSubscriptions } }}
                </span>
              </div>

              @if (notice()?.planId === plan.id) {
                <app-alert tone="success">{{
                  'admin.plans.done.' + notice()!.mode | transloco: { version: plan.version }
                }}</app-alert>
              }

              <dl
                class="m-0 grid grid-cols-3 gap-3"
                [class.sm:grid-cols-4]="plan.audience === 'CENTER'"
              >
                <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-tag text-muted">
                    {{ 'admin.billing.usageOf.students' | transloco }}
                  </dt>
                  <dd class="num m-0 text-body font-semibold">
                    {{ plan.limits.maxStudents | lxNumber }}
                  </dd>
                </div>
                <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-tag text-muted">
                    {{ 'admin.billing.usageOf.storageGb' | transloco }}
                  </dt>
                  <dd class="num m-0 text-body font-semibold">
                    {{ plan.limits.maxStorageGb | lxNumber }}
                  </dd>
                </div>
                <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                  <dt class="text-tag text-muted">
                    {{ 'admin.billing.usageOf.assistants' | transloco }}
                  </dt>
                  <dd class="num m-0 text-body font-semibold">
                    {{ plan.limits.maxAssistants | lxNumber }}
                  </dd>
                </div>
                @if (plan.audience === 'CENTER') {
                  <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                    <dt class="text-tag text-muted">
                      {{ 'admin.billing.usageOf.branches' | transloco }}
                    </dt>
                    <dd class="num m-0 text-body font-semibold">
                      {{ plan.limits.maxBranches | lxNumber }}
                    </dd>
                  </div>
                  <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
                    <dt class="text-tag text-muted">
                      {{ 'admin.billing.usageOf.teachers' | transloco }}
                    </dt>
                    <dd class="num m-0 text-body font-semibold">
                      {{ plan.limits.maxTeachers | lxNumber }}
                    </dd>
                  </div>
                }
              </dl>

              @if (plan.limits.ownPlatform) {
                <span
                  class="flex items-center gap-1.5 self-start rounded-full bg-row px-3 py-1.5 text-caption"
                  ><app-icon name="globe" [size]="14" />{{
                    'admin.plans.ownPlatform' | transloco
                  }}</span
                >
              }
              @if (plan.isTrial) {
                <p class="num m-0 text-caption">
                  {{ 'admin.plans.trialLength' | transloco }}:
                  <span class="font-semibold">{{
                    plan.trialMonths ?? 0 | lxCount: 'admin.billing.months'
                  }}</span>
                  · {{ 'admin.plans.trialFree' | transloco }}
                </p>
              } @else {
                <div class="flex flex-wrap gap-2">
                  @for (period of periods; track period) {
                    @if (plan.prices[key(period)] !== undefined) {
                      <span class="num rounded-full bg-row px-3 py-1.5 text-caption">
                        {{ period | lxCount: 'admin.billing.months' }} ·
                        <span class="font-semibold">{{
                          'admin.billing.egp'
                            | transloco: { amount: pounds(plan.prices[key(period)]!) }
                        }}</span>
                      </span>
                    }
                  }
                </div>
              }

              @if (editing()?.planId === plan.id) {
                <div class="flex flex-col gap-3 border-t border-line pt-4">
                  <p class="m-0 text-body font-medium">
                    {{ 'admin.plans.form.title.' + editing()!.mode | transloco }}
                  </p>
                  <app-plan-form
                    [mode]="editing()!.mode"
                    [plan]="plan"
                    (saved)="saved($event, editing()!.mode)"
                    (canceled)="close()"
                  />
                </div>
              } @else {
                <div class="flex flex-wrap gap-2">
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    (click)="edit(plan.id, 'terms')"
                  >
                    {{ 'admin.plans.editTerms' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    (click)="edit(plan.id, 'details')"
                  >
                    <app-icon name="pencil" [size]="15" />{{
                      'admin.plans.editDetails' | transloco
                    }}
                  </button>
                </div>
              }
            </li>
          }
        </ul>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class AdminPlansPage implements OnInit {
  private readonly api = inject(AdminApi);
  private readonly language = inject(LanguageService);

  protected readonly plans = signal<PlanSummary[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly editing = signal<Editing | null>(null);
  protected readonly notice = signal<Editing | null>(null);
  protected readonly periods = PLAN_PERIODS;

  protected readonly creating = computed(() => this.editing()?.mode === 'create');
  /** Teachers' plans, then centers'; each in the order buyers see them, the trial first on ties. */
  protected readonly sorted = computed(() =>
    this.plans()
      ?.slice()
      .sort(
        (a, b) =>
          Number(a.audience === 'CENTER') - Number(b.audience === 'CENTER') ||
          a.sortOrder - b.sortOrder ||
          Number(b.isTrial) - Number(a.isTrial) ||
          a.code.localeCompare(b.code),
      ),
  );

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.plans.set(await this.api.plans());
    } catch {
      this.failed.set(true);
    }
  }

  protected name(plan: PlanSummary): string {
    return this.language.lang() === 'ar' ? plan.nameAr : plan.nameEn;
  }

  protected tag(plan: PlanSummary): 'TRIAL' | 'OFFERED' | 'HIDDEN' {
    if (plan.isTrial) return 'TRIAL';
    return plan.isActive ? 'OFFERED' : 'HIDDEN';
  }

  protected tone(plan: PlanSummary): string {
    return {
      TRIAL: 'bg-row text-fg',
      OFFERED: 'bg-positive-soft text-fg',
      HIDDEN: 'bg-row text-muted',
    }[this.tag(plan)];
  }

  protected key(period: PlanPeriod): `${PlanPeriod}` {
    return `${period}`;
  }

  protected pounds(piasters: number): string {
    return this.language.formatNumber(piasters / 100, { maximumFractionDigits: 2 });
  }

  protected edit(planId: string | null, mode: PlanFormMode): void {
    this.notice.set(null);
    this.editing.set({ planId, mode });
  }

  protected close(): void {
    this.editing.set(null);
  }

  protected saved(plan: PlanSummary, mode: PlanFormMode): void {
    this.plans.update((list) => {
      const rest = (list ?? []).filter((p) => p.id !== plan.id);
      return [...rest, plan];
    });
    this.editing.set(null);
    this.notice.set({ planId: plan.id, mode });
  }
}
