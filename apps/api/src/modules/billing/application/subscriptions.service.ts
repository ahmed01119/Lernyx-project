import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  PaymentSummary,
  PlanAudience,
  PlanLimits,
  recordSubscriptionSchema,
  SubscriptionState,
  SubscriptionSummary,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import type { Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import type { WorkspaceLifecycle } from '../../workspaces/application/workspace-lifecycle.port.js';
import {
  addMonths,
  currentOf,
  graceEndsAt,
  nextOf,
  startOfNewSubscription,
  stateOf,
} from '../domain/subscription-rules.js';
import type { PaymentRow } from '../infrastructure/billing.schema.js';
import {
  BillingRepository,
  type SubscriptionWithPlan,
} from '../infrastructure/billing.repository.js';

type RecordInput = z.output<typeof recordSubscriptionSchema>;

/** The plan in force for a workspace: what limits apply and whether writes are allowed. */
export interface PlanInForce {
  state: SubscriptionState;
  limits: PlanLimits;
  endsAt: string | null;
}

/** A workspace's plan for the platform reports: the one in force, else the latest one. */
export interface WorkspacePlan {
  planId: string;
  /** The free trial plan, which the platform reports keep apart from paid plans. */
  trialPlan: boolean;
  state: SubscriptionState;
  endsAt: string;
  name: { ar: string; en: string };
  /** Storage allowed now; 0 with no plan in force. */
  storageGb: number;
}

/** A workspace to remind about renewing (M4.5c-2). */
export interface RenewalDue {
  workspaceId: string;
  state: 'TRIAL' | 'ACTIVE' | 'GRACE';
  plan: { ar: string; en: string };
  endsAt: Date;
  graceEndsAt: Date;
}

// With no subscription (never approved, or expired), nothing new can be added.
const NO_LIMITS: PlanLimits = {
  maxStudents: 0,
  maxStorageGb: 0,
  maxAssistants: 0,
  ownPlatform: false,
  maxBranches: 0,
  maxTeachers: 0,
};

/**
 * Workspace subscriptions (D24–D28). Every method runs in the caller's transaction, scoped to
 * the workspace (staff reading their own) or to the Super Admin (writes).
 */
@Injectable()
export class SubscriptionsService implements WorkspaceLifecycle {
  constructor(
    private readonly repo: BillingRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  /**
   * Starts the free trial when a teacher or a center is approved (D24, D27, D96), each on its
   * own trial plan. Called once per workspace.
   */
  async onApproved(tx: Tx, workspaceId: string, type: PlanAudience): Promise<void> {
    if ((await this.repo.listSubscriptions(tx, workspaceId)).length > 0) return;
    const trial = await this.repo.findTrialPlan(tx, type);
    if (!trial) throw new Error('No trial plan configured');
    const now = new Date();
    const sub = await this.repo.insertSubscription(tx, {
      workspaceId,
      planVersionId: trial.version.id,
      isTrial: true,
      periodMonths: null,
      startsAt: now,
      endsAt: addMonths(now, trial.version.trialMonths ?? 3),
      createdByUserId: requestContext.get()?.userId ?? null,
    });
    await this.audit.record(tx, {
      action: 'subscription.trial.start',
      entityType: 'workspace_subscription',
      entityId: sub.id,
      after: { planVersionId: trial.version.id, endsAt: sub.endsAt.toISOString() },
    });
  }

  async planInForce(tx: Tx, workspaceId: string): Promise<PlanInForce> {
    const now = new Date();
    const current = currentOf(await this.repo.listSubscriptions(tx, workspaceId), now);
    return {
      state: stateOf(current, now),
      limits: current ? limitsOf(current) : NO_LIMITS,
      endsAt: current?.endsAt.toISOString() ?? null,
    };
  }

  /**
   * The plan in force of every workspace, for the platform reports (M4.5c-1, Super Admin
   * scope): its state, last day, name and storage limit. Workspaces with no subscription are
   * left out.
   */
  async plansOf(tx: Tx): Promise<Map<string, WorkspacePlan>> {
    const now = new Date();
    const byWorkspace = new Map<string, SubscriptionWithPlan[]>();
    for (const s of await this.repo.listAllSubscriptions(tx)) {
      byWorkspace.set(s.workspaceId, [...(byWorkspace.get(s.workspaceId) ?? []), s]);
    }
    const plans = new Map<string, WorkspacePlan>();
    for (const [workspaceId, subs] of byWorkspace) {
      const current = currentOf(subs, now);
      const shown = current ?? subs[0];
      plans.set(workspaceId, {
        planId: shown.plan.id,
        trialPlan: shown.plan.isTrial,
        state: stateOf(current, now),
        endsAt: shown.endsAt.toISOString(),
        name: { ar: shown.plan.nameAr, en: shown.plan.nameEn },
        storageGb: current ? limitsOf(current).maxStorageGb : 0,
      });
    }
    return plans;
  }

  /**
   * Workspaces whose paid time or trial ends within `days`, or that are in their grace days,
   * with no renewal scheduled after it (M4.5c-2, Super Admin scope). Grace first, then by end.
   */
  async renewalsDue(tx: Tx, days: number): Promise<RenewalDue[]> {
    const now = new Date();
    const until = new Date(now.getTime() + days * 86_400_000);
    const byWorkspace = new Map<string, SubscriptionWithPlan[]>();
    for (const s of await this.repo.listAllSubscriptions(tx)) {
      byWorkspace.set(s.workspaceId, [...(byWorkspace.get(s.workspaceId) ?? []), s]);
    }
    const due: RenewalDue[] = [];
    for (const [workspaceId, subs] of byWorkspace) {
      const current = currentOf(subs, now);
      if (!current || nextOf(subs, now)) continue;
      const state = stateOf(current, now);
      if (state === 'NONE' || state === 'EXPIRED') continue;
      if (state !== 'GRACE' && current.endsAt > until) continue;
      due.push({
        workspaceId,
        state,
        plan: { ar: current.plan.nameAr, en: current.plan.nameEn },
        endsAt: current.endsAt,
        graceEndsAt: graceEndsAt(current),
      });
    }
    return due.sort(
      (a, b) =>
        Number(b.state === 'GRACE') - Number(a.state === 'GRACE') ||
        a.endsAt.getTime() - b.endsAt.getTime(),
    );
  }

  async overview(tx: Tx, workspaceId: string) {
    const now = new Date();
    const subs = await this.repo.listSubscriptions(tx, workspaceId);
    const current = currentOf(subs, now);
    const next = nextOf(subs, now);
    return {
      state: stateOf(current, now),
      current: current ? toSummary(current) : null,
      next: next ? toSummary(next) : null,
      limits: current ? limitsOf(current) : NO_LIMITS,
      history: subs.map(toSummary),
    };
  }

  async payments(tx: Tx, workspaceId: string): Promise<PaymentSummary[]> {
    return (await this.repo.listPayments(tx, workspaceId)).map(toPayment);
  }

  /**
   * Records a manual payment and the subscription it buys (D28). An upgrade starts at once and
   * replaces any not-yet-started subscription; a renewal or downgrade starts when the paid time
   * ends (D64). Transaction scope: Super Admin, workspace set for the audit rows.
   */
  async record(
    tx: Tx,
    workspaceId: string,
    audience: PlanAudience,
    input: RecordInput,
  ): Promise<void> {
    const found = await this.repo.findPlan(tx, input.planId);
    if (!found) throw new AppError('PLAN_NOT_FOUND', HttpStatus.NOT_FOUND);
    const { plan, version } = found;
    // A center buys a center plan, a teacher a teacher plan (D96).
    if (plan.audience !== audience) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'planId', code: 'INVALID' }],
      });
    }
    if (plan.isTrial || version.prices[String(input.periodMonths) as '1'] === undefined) {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'periodMonths', code: 'INVALID' }],
      });
    }

    const now = new Date();
    const subs = await this.repo.listSubscriptions(tx, workspaceId);
    const current = currentOf(subs, now);
    // Renewals and downgrades queue after the current subscription (the trial included) and
    // anything already queued. Older rows were replaced by an upgrade and no longer count.
    const lastEnd = subs
      .filter((s) => !s.canceledAt && (!current || s.startsAt >= current.startsAt))
      .reduce<Date | undefined>(
        (latest, s) => (!latest || s.endsAt > latest ? s.endsAt : latest),
        undefined,
      );
    const { startsAt, upgrade } = startOfNewSubscription(
      now,
      stateOf(current, now),
      current ? limitsOf(current) : undefined,
      limitsOf({ version }),
      lastEnd,
    );
    const canceled = upgrade ? await this.repo.cancelScheduled(tx, workspaceId, now) : [];

    const adminUserId = requestContext.get()!.userId!;
    const sub = await this.repo.insertSubscription(tx, {
      workspaceId,
      planVersionId: version.id,
      isTrial: false,
      periodMonths: input.periodMonths,
      startsAt,
      endsAt: addMonths(startsAt, input.periodMonths),
      createdByUserId: adminUserId,
    });
    const payment = await this.repo.insertPayment(tx, {
      workspaceId,
      subscriptionId: sub.id,
      amountPiasters: input.payment.amountPiasters,
      method: input.payment.method,
      reference: input.payment.reference ?? null,
      paidAt: input.payment.paidAt ? new Date(input.payment.paidAt) : now,
      notes: input.payment.notes ?? null,
      recordedByUserId: adminUserId,
    });
    await this.audit.record(tx, {
      action: upgrade ? 'subscription.upgrade' : 'subscription.purchase',
      entityType: 'workspace_subscription',
      entityId: sub.id,
      after: {
        plan: plan.code,
        version: version.version,
        periodMonths: input.periodMonths,
        startsAt: sub.startsAt.toISOString(),
        endsAt: sub.endsAt.toISOString(),
        paymentId: payment.id,
        amountPiasters: payment.amountPiasters,
        canceledScheduled: canceled,
      },
    });
  }
}

function limitsOf(sub: { version: SubscriptionWithPlan['version'] }): PlanLimits {
  return {
    maxStudents: sub.version.maxStudents,
    maxStorageGb: sub.version.maxStorageGb,
    maxAssistants: sub.version.maxAssistants,
    ownPlatform: sub.version.ownPlatform,
    maxBranches: sub.version.maxBranches,
    maxTeachers: sub.version.maxTeachers,
  };
}

function toSummary(sub: SubscriptionWithPlan): SubscriptionSummary {
  return {
    id: sub.id,
    plan: {
      id: sub.plan.id,
      code: sub.plan.code,
      nameAr: sub.plan.nameAr,
      nameEn: sub.plan.nameEn,
      version: sub.version.version,
    },
    limits: limitsOf(sub),
    isTrial: sub.isTrial,
    periodMonths: sub.periodMonths,
    startsAt: sub.startsAt.toISOString(),
    endsAt: sub.endsAt.toISOString(),
    graceEndsAt: graceEndsAt(sub).toISOString(),
    canceledAt: sub.canceledAt?.toISOString() ?? null,
  };
}

function toPayment(payment: PaymentRow): PaymentSummary {
  return {
    id: payment.id,
    subscriptionId: payment.subscriptionId,
    amountPiasters: payment.amountPiasters,
    method: payment.method,
    reference: payment.reference,
    paidAt: payment.paidAt.toISOString(),
    notes: payment.notes,
  };
}
