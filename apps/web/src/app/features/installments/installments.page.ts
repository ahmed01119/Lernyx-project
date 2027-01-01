import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { cairoToday, type TeamInstallmentPlan } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxMoneyPipe } from '../commerce/price-text';
import { InstallmentParts } from './installment-parts';
import { InstallmentsApi } from './installments.api';

type View = 'active' | 'closed';

/**
 * Prices students are paying in parts (M8.3), the one owed longest first. Receipts are answered on
 * their own page; here the team gives more time or stops a plan.
 */
@Component({
  selector: 'app-installments-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    Alert,
    Button,
    FormField,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    InstallmentParts,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'installments.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'installments.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        class="w-full max-w-sm"
        [options]="views()"
        [value]="view()"
        [label]="'installments.title' | transloco"
        (valueChange)="show($event)"
      />

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (plans(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-2">
            @for (p of list; track p.id; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col">
                    <strong class="text-heading font-semibold break-words"
                      ><bdi>{{ p.student.fullName }}</bdi></strong
                    >
                    <span class="text-caption break-words"
                      ><bdi>{{ p.target.title }}</bdi></span
                    >
                    @if (p.student.phone; as phone) {
                      <a class="num self-start text-caption text-muted" [href]="'tel:' + phone"
                        ><bdi dir="ltr">{{ phone }}</bdi></a
                      >
                    }
                  </div>
                  <span
                    class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                    [class]="chip(p).look"
                    >{{ 'installments.state.' + chip(p).key | transloco }}</span
                  >
                </div>
                <app-installment-parts
                  [parts]="p.parts"
                  [late]="p.late"
                  [open]="p.state === 'ACTIVE'"
                />
                <p class="num m-0 text-caption text-muted">
                  {{ 'installments.total' | transloco: { amount: (p.totalPiasters | lxMoney) } }}
                  @if (p.late && !p.paused && !p.waiting) {
                    ·
                    {{
                      'installments.team.stopsAfter'
                        | transloco: { date: (p.stopsOn | lxDate: day) }
                    }}
                  }
                </p>
                @if (canAct && p.state === 'ACTIVE') {
                  @if (failed()?.id === p.id && failed()?.message; as message) {
                    <app-alert>{{ message | transloco }}</app-alert>
                  }
                  @if (acting()?.id === p.id) {
                    @if (acting()?.what === 'postpone') {
                      <form
                        class="flex flex-col gap-3 rounded-row bg-row p-4"
                        (submit)="$event.preventDefault(); postpone(p, date.value)"
                      >
                        <app-field
                          [for]="'due-' + p.id"
                          [label]="'installments.team.newDay' | transloco"
                          [hint]="'installments.team.postponeHint' | transloco"
                          [error]="dayError()"
                        >
                          <input
                            #date
                            class="lx-input num max-w-56 bg-card"
                            type="date"
                            [id]="'due-' + p.id"
                            [min]="today"
                            (input)="dayError.set(null)"
                            [attr.aria-invalid]="!!dayError()"
                          />
                        </app-field>
                        <div class="flex flex-wrap gap-2">
                          <button
                            appButton
                            type="submit"
                            variant="accent"
                            size="sm"
                            [loading]="busy()"
                          >
                            {{ 'installments.team.postponeSave' | transloco }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="acting.set(null)"
                          >
                            {{ 'common.cancel' | transloco }}
                          </button>
                        </div>
                      </form>
                    } @else {
                      <div class="flex flex-col gap-3 rounded-row bg-accent-soft p-4">
                        <p class="m-0 text-caption text-accent-text">
                          {{ 'installments.team.stopConfirm' | transloco }}
                        </p>
                        <div class="flex flex-wrap gap-2">
                          <button
                            appButton
                            type="button"
                            variant="accent"
                            size="sm"
                            [loading]="busy()"
                            (click)="stop(p)"
                          >
                            {{ 'installments.team.stop' | transloco }}
                          </button>
                          <button
                            appButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            (click)="acting.set(null)"
                          >
                            {{ 'common.cancel' | transloco }}
                          </button>
                        </div>
                      </div>
                    }
                  } @else {
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        (click)="start(p, 'postpone')"
                      >
                        {{ 'installments.team.postpone' | transloco }}
                      </button>
                      @if (!p.waiting) {
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          (click)="start(p, 'stop')"
                        >
                          {{ 'installments.team.stop' | transloco }}
                        </button>
                      }
                    </div>
                  }
                }
              </li>
            }
          </ul>
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="wallet"
              [title]="'installments.empty.' + view() + '.title' | transloco"
              [body]="'installments.empty.' + view() + '.body' | transloco"
            />
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class InstallmentsPage {
  private readonly api = inject(InstallmentsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly canAct = inject(WorkspaceContext).can('commerce.receipt.approve');

  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly today = cairoToday();
  protected readonly view = signal<View>('active');
  protected readonly plans = signal<TeamInstallmentPlan[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** The plan being changed, and how. */
  protected readonly acting = signal<{ id: string; what: 'postpone' | 'stop' } | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal<{ id: string; message: string } | null>(null);
  protected readonly dayError = signal<string | null>(null);

  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    return (['active', 'closed'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`installments.view.${value}`),
    }));
  });

  constructor() {
    void this.load();
  }

  protected chip(p: TeamInstallmentPlan): { key: string; look: string } {
    if (p.state !== 'ACTIVE') {
      return {
        key: p.state,
        look: p.state === 'DONE' ? 'bg-positive-soft text-positive-text' : 'bg-row text-muted',
      };
    }
    if (p.waiting) return { key: 'WAITING', look: 'bg-row text-fg' };
    if (p.paused) return { key: 'PAUSED', look: 'bg-accent-soft text-accent-text' };
    return p.late
      ? { key: 'LATE', look: 'bg-accent-soft text-accent-text' }
      : { key: 'ACTIVE', look: 'bg-positive-soft text-positive-text' };
  }

  protected show(view: View): void {
    this.view.set(view);
    void this.load();
  }

  protected async load(): Promise<void> {
    const view = this.view();
    this.plans.set(null);
    this.acting.set(null);
    this.loadError.set(null);
    try {
      const plans = await this.api.list(view);
      if (view === this.view()) this.plans.set(plans);
    } catch (e) {
      if (view === this.view()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected start({ id }: TeamInstallmentPlan, what: 'postpone' | 'stop'): void {
    this.failed.set(null);
    this.dayError.set(null);
    this.acting.set({ id, what });
  }

  protected async postpone(p: TeamInstallmentPlan, dueOn: string): Promise<void> {
    this.dayError.set(dueOn ? null : 'REQUIRED');
    if (dueOn) await this.act(p, () => this.api.postpone(p, dueOn));
  }

  protected async stop(p: TeamInstallmentPlan): Promise<void> {
    await this.act(p, () => this.api.cancel(p));
  }

  private async act(
    p: TeamInstallmentPlan,
    action: () => Promise<TeamInstallmentPlan>,
  ): Promise<void> {
    this.busy.set(true);
    this.failed.set(null);
    try {
      const after = await action();
      this.plans.update(
        (list) =>
          list
            ?.map((x) => (x.id === p.id ? after : x))
            // A stopped one is with the finished ones from now on.
            .filter((x) => x.state === 'ACTIVE') ?? null,
      );
      this.acting.set(null);
    } catch (e) {
      const error = toApiError(e);
      const day = error.fieldCode('dueOn');
      if (day) this.dayError.set(day === 'TOO_HIGH' ? 'AFTER_ACCESS' : day);
      else {
        // Paid or changed meanwhile: show it as it is now, with what happened.
        if (error.code === 'VERSION_CONFLICT') await this.load();
        this.failed.set({ id: p.id, message: error.messageKey });
      }
    } finally {
      this.busy.set(false);
    }
  }
}
