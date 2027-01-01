import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AdminWorkspaceDetail } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Autofocus } from '../../shared/ui/autofocus';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { GovernoratePipe } from '../centers/governorate.pipe';
import { AdminApi, type WorkspaceDecision } from './admin.api';
import { WorkspaceBilling } from './workspace-billing';
import { WorkspaceStatusTag } from './workspace-status';

/** Rejecting and suspending need a reason the teacher reads (3 to 500 characters, API rule). */
const REASON_MIN = 3;
const REASON_MAX = 500;

/**
 * One workspace for the Super Admin (A2, A3): owner and contact details, the reason of a
 * rejection or suspension, the decisions its status allows (each emails the owner), and for an
 * approved workspace its subscription, usage and payments.
 */
@Component({
  selector: 'app-admin-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    GovernoratePipe,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxNumberPipe,
    Autofocus,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    WorkspaceBilling,
    WorkspaceStatusTag,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="/admin/workspaces"
        class="flex w-fit items-center gap-1.5 text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />
        {{ 'admin.workspaces.title' | transloco }}
      </a>

      @if (notFound()) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state icon="alert" [title]="'errors.WORKSPACE_NOT_FOUND' | transloco" />
        </section>
      } @else if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state (retry)="load()" />
        </section>
      } @else if (workspace(); as w) {
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-3">
            <h1 class="m-0 text-title font-semibold">
              <bdi>{{ w.name }}</bdi>
            </h1>
            <app-workspace-status [status]="w.status" />
          </div>
          <p class="num m-0 text-caption text-muted">
            <a
              routerLink="/admin/audit"
              [queryParams]="{ workspace: w.id, workspaceName: w.name }"
              class="text-muted hover:text-fg"
              >{{ 'admin.workspace.auditLink' | transloco }}</a
            >
            ·
            <bdi dir="ltr">/t/{{ w.slug }}</bdi> ·
            {{ 'admin.dashboard.submitted' | transloco: { date: (w.submittedAt | lxDate) } }}
            @if (w.reviewedAt) {
              · {{ 'admin.workspace.reviewed' | transloco: { date: (w.reviewedAt | lxDate) } }}
            }
          </p>
        </div>

        @if (done(); as key) {
          <app-alert tone="success">{{ key | transloco }}</app-alert>
        }
        @if (error(); as key) {
          <app-alert>{{ key | transloco }}</app-alert>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div class="flex flex-col gap-5">
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'admin.workspace.owner' | transloco }}
              </h2>
              <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-body">
                <dt class="text-muted">{{ 'admin.workspace.name' | transloco }}</dt>
                <dd class="m-0 font-medium">
                  <bdi>{{ w.owner.fullName }}</bdi>
                </dd>
                <dt class="text-muted">{{ 'admin.workspace.email' | transloco }}</dt>
                <dd class="m-0 truncate">
                  @if (w.owner.email) {
                    <a [href]="'mailto:' + w.owner.email" class="text-fg" dir="ltr">{{
                      w.owner.email
                    }}</a>
                  } @else {
                    <span class="text-muted">—</span>
                  }
                </dd>
                <dt class="text-muted">{{ 'admin.workspace.phone' | transloco }}</dt>
                <dd class="num m-0" dir="ltr">{{ w.owner.phone ?? '—' }}</dd>
                <dt class="text-muted">{{ 'admin.workspace.contactPhone' | transloco }}</dt>
                <dd class="num m-0" dir="ltr">{{ w.contactPhone ?? '—' }}</dd>
                <dt class="text-muted">{{ 'admin.workspace.type' | transloco }}</dt>
                <dd class="m-0">{{ 'admin.workspace.types.' + w.type | transloco }}</dd>
                @if (w.type === 'CENTER') {
                  <dt class="text-muted">{{ 'admin.workspace.governorate' | transloco }}</dt>
                  <dd class="m-0">{{ (w.governorate | lxGovernorate) || '—' }}</dd>
                  <dt class="text-muted">{{ 'admin.workspace.branches' | transloco }}</dt>
                  <dd class="num m-0">{{ w.branchCount | lxNumber }}</dd>
                  <dt class="text-muted">{{ 'admin.workspace.teachers' | transloco }}</dt>
                  <dd class="num m-0">{{ w.teacherCount | lxNumber }}</dd>
                }
              </dl>
            </section>

            @if (w.rejectionReason && (w.status === 'REJECTED' || w.status === 'SUSPENDED')) {
              <section class="flex flex-col gap-2 rounded-card bg-card p-5 shadow-card">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'admin.workspace.reasonTitle.' + w.status | transloco }}
                </h2>
                <p class="m-0 text-body whitespace-pre-line">
                  <bdi>{{ w.rejectionReason }}</bdi>
                </p>
              </section>
            }
          </div>

          <div class="flex flex-col gap-5">
            <!-- With a subscription, the billing usage card shows these counts against the limits. -->
            @if (!hasBilling()) {
              <section class="grid grid-cols-2 gap-3">
                <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
                  <span class="text-caption text-muted">{{
                    'admin.workspace.students' | transloco
                  }}</span>
                  <span class="num text-kpi font-semibold">{{ w.studentCount | lxNumber }}</span>
                </div>
                <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
                  <span class="text-caption text-muted">{{
                    'admin.workspace.assistants' | transloco
                  }}</span>
                  <span class="num text-kpi font-semibold">{{ w.staffCount | lxNumber }}</span>
                </div>
              </section>
            }

            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'admin.workspace.actions' | transloco }}
              </h2>

              @switch (asking()) {
                @case (null) {
                  @switch (w.status) {
                    @case ('PENDING_APPROVAL') {
                      <p class="m-0 text-caption text-muted">
                        {{ 'admin.workspace.pendingHint' | transloco }}
                      </p>
                      <div class="flex flex-wrap gap-2">
                        <button appButton type="button" variant="accent" (click)="ask('approve')">
                          <app-icon name="check" [size]="17" />{{
                            'admin.workspace.approve' | transloco
                          }}
                        </button>
                        <button appButton type="button" variant="outline" (click)="ask('reject')">
                          {{ 'admin.workspace.reject' | transloco }}
                        </button>
                      </div>
                    }
                    @case ('ACTIVE') {
                      <p class="m-0 text-caption text-muted">
                        {{ 'admin.workspace.activeHint' | transloco }}
                      </p>
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        class="self-start"
                        (click)="ask('suspend')"
                      >
                        {{ 'admin.workspace.suspend' | transloco }}
                      </button>
                    }
                    @case ('SUSPENDED') {
                      <p class="m-0 text-caption text-muted">
                        {{ 'admin.workspace.suspendedHint' | transloco }}
                      </p>
                      <button
                        appButton
                        type="button"
                        variant="ink"
                        class="self-start"
                        (click)="ask('reactivate')"
                      >
                        {{ 'admin.workspace.reactivate' | transloco }}
                      </button>
                    }
                    @case ('REJECTED') {
                      <p class="m-0 text-caption text-muted">
                        {{ 'admin.workspace.rejectedHint' | transloco }}
                      </p>
                    }
                  }
                }
                @default {
                  <div class="flex flex-col gap-3 rounded-row bg-row p-4">
                    <p class="m-0 text-body font-medium">
                      {{ 'admin.workspace.confirm.' + asking() | transloco }}
                    </p>
                    @if (needsReason()) {
                      <label class="flex flex-col gap-1.5">
                        <span class="text-caption font-medium">{{
                          'admin.workspace.reasonLabel' | transloco
                        }}</span>
                        <textarea
                          #reasonBox
                          appAutofocus
                          class="lx-input bg-card"
                          rows="3"
                          [attr.maxlength]="reasonMax"
                          [value]="reason()"
                          (input)="reason.set(reasonBox.value)"
                          [attr.aria-invalid]="reasonTooShort() || null"
                        ></textarea>
                        <span class="num flex justify-between gap-3 text-tag text-muted">
                          <span>{{ 'admin.workspace.reasonHint' | transloco }}</span>
                          <span>{{ reason().trim().length }}/{{ reasonMax }}</span>
                        </span>
                      </label>
                    }
                    <div class="flex flex-wrap gap-2">
                      <button
                        appButton
                        type="button"
                        [variant]="
                          asking() === 'approve' || asking() === 'reactivate' ? 'accent' : 'ink'
                        "
                        size="sm"
                        [loading]="busy()"
                        [disabled]="needsReason() && reason().trim().length < reasonMin"
                        (click)="decide()"
                      >
                        {{ 'admin.workspace.confirmButton.' + asking() | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="asking.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </div>
                  </div>
                }
              }
            </section>
          </div>
        </div>

        @if (hasBilling()) {
          <app-workspace-billing [workspaceId]="w.id" [audience]="w.type" />
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class AdminWorkspacePage implements OnInit {
  private readonly api = inject(AdminApi);

  /** From the address: /admin/workspaces/:id. */
  readonly id = input.required<string>();

  protected readonly workspace = signal<AdminWorkspaceDetail | null>(null);
  protected readonly failed = signal(false);
  protected readonly notFound = signal(false);
  protected readonly asking = signal<WorkspaceDecision | null>(null);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly reasonMin = REASON_MIN;
  protected readonly reasonMax = REASON_MAX;

  /** Approved workspaces have a subscription (the trial at least) to show and pay for. */
  protected readonly hasBilling = computed(() => {
    const status = this.workspace()?.status;
    return status === 'ACTIVE' || status === 'SUSPENDED';
  });
  protected readonly needsReason = computed(
    () => this.asking() === 'reject' || this.asking() === 'suspend',
  );
  protected readonly reasonTooShort = computed(
    () => this.reason().length > 0 && this.reason().trim().length < REASON_MIN,
  );

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.workspace.set(await this.api.workspace(this.id()));
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'WORKSPACE_NOT_FOUND' || error.code === 'VALIDATION_FAILED') {
        this.notFound.set(true);
      } else {
        this.failed.set(true);
      }
    }
  }

  protected ask(decision: WorkspaceDecision): void {
    this.done.set(null);
    this.error.set(null);
    this.reason.set('');
    this.asking.set(decision);
  }

  protected async decide(): Promise<void> {
    const decision = this.asking();
    if (!decision || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const reason = this.needsReason() ? this.reason().trim() : undefined;
      this.workspace.set(await this.api.decide(this.id(), decision, reason));
      this.asking.set(null);
      this.done.set(`admin.workspace.done.${decision}`);
    } catch (e) {
      const error = toApiError(e);
      this.error.set(error.messageKey);
      // Someone else changed it meanwhile: show the current state and its actions.
      if (error.code === 'WORKSPACE_STATUS_CONFLICT') {
        this.asking.set(null);
        await this.load();
      }
    } finally {
      this.busy.set(false);
    }
  }
}
