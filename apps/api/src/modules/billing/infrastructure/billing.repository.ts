import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type PaymentRow,
  type PlanRow,
  type PlanVersionRow,
  platformPlans,
  platformPlanVersions,
  type SubscriptionRow,
  workspaceSubscriptionPayments,
  workspaceSubscriptions,
} from './billing.schema.js';

export type SubscriptionWithPlan = SubscriptionRow & { version: PlanVersionRow; plan: PlanRow };

/** Data access for platform billing. Workspace tables are row-level secured. */
@Injectable()
export class BillingRepository {
  // ---- Plans (platform data) ----

  async listPlans(tx: Tx): Promise<{ plan: PlanRow; version: PlanVersionRow }[]> {
    const plans = await tx
      .select()
      .from(platformPlans)
      .orderBy(asc(platformPlans.sortOrder), asc(platformPlans.id));
    const versions = await tx
      .select()
      .from(platformPlanVersions)
      .orderBy(desc(platformPlanVersions.version));
    return plans.flatMap((plan) => {
      const version = versions.find((v) => v.planId === plan.id);
      return version ? [{ plan, version }] : [];
    });
  }

  async findPlan(
    tx: Tx,
    id: string,
  ): Promise<{ plan: PlanRow; version: PlanVersionRow } | undefined> {
    const [plan] = await tx.select().from(platformPlans).where(eq(platformPlans.id, id));
    if (!plan) return undefined;
    const [version] = await tx
      .select()
      .from(platformPlanVersions)
      .where(eq(platformPlanVersions.planId, id))
      .orderBy(desc(platformPlanVersions.version))
      .limit(1);
    return version ? { plan, version } : undefined;
  }

  /** The free trial for teachers or for centers (M5.1, D96). */
  async findTrialPlan(tx: Tx, audience: PlanRow['audience']) {
    const [row] = await tx
      .select({ id: platformPlans.id })
      .from(platformPlans)
      .where(and(eq(platformPlans.isTrial, true), eq(platformPlans.audience, audience)))
      .orderBy(asc(platformPlans.sortOrder))
      .limit(1);
    return row ? this.findPlan(tx, row.id) : undefined;
  }

  async insertPlan(
    tx: Tx,
    data: Pick<PlanRow, 'code' | 'nameAr' | 'nameEn' | 'sortOrder' | 'audience'>,
  ): Promise<PlanRow> {
    const [row] = await tx.insert(platformPlans).values(data).returning();
    return row;
  }

  async updatePlan(
    tx: Tx,
    id: string,
    data: Partial<Pick<PlanRow, 'nameAr' | 'nameEn' | 'isActive' | 'sortOrder'>>,
  ): Promise<void> {
    await tx.update(platformPlans).set(data).where(eq(platformPlans.id, id));
  }

  async insertVersion(
    tx: Tx,
    data: Omit<PlanVersionRow, 'id' | 'createdAt'>,
  ): Promise<PlanVersionRow> {
    const [row] = await tx.insert(platformPlanVersions).values(data).returning();
    return row;
  }

  /** Subscriptions in force right now, per plan (Super Admin scope). */
  async activeSubscriptionCounts(tx: Tx): Promise<Map<string, number>> {
    const rows = await tx
      .select({ planId: platformPlanVersions.planId, value: count() })
      .from(workspaceSubscriptions)
      .innerJoin(
        platformPlanVersions,
        eq(platformPlanVersions.id, workspaceSubscriptions.planVersionId),
      )
      .where(
        and(
          isNull(workspaceSubscriptions.canceledAt),
          lte(workspaceSubscriptions.startsAt, sql`now()`),
          gt(workspaceSubscriptions.endsAt, sql`now()`),
        ),
      )
      .groupBy(platformPlanVersions.planId);
    return new Map(rows.map((r) => [r.planId, r.value]));
  }

  // ---- Subscriptions (row-level secured) ----

  async listSubscriptions(tx: Tx, workspaceId: string): Promise<SubscriptionWithPlan[]> {
    const rows = await tx
      .select({ sub: workspaceSubscriptions, version: platformPlanVersions, plan: platformPlans })
      .from(workspaceSubscriptions)
      .innerJoin(
        platformPlanVersions,
        eq(platformPlanVersions.id, workspaceSubscriptions.planVersionId),
      )
      .innerJoin(platformPlans, eq(platformPlans.id, platformPlanVersions.planId))
      .where(eq(workspaceSubscriptions.workspaceId, workspaceId))
      .orderBy(desc(workspaceSubscriptions.startsAt));
    return rows.map((r) => ({ ...r.sub, version: r.version, plan: r.plan }));
  }

  /** Every workspace's subscriptions with their plan, newest first (Super Admin scope). */
  async listAllSubscriptions(tx: Tx): Promise<SubscriptionWithPlan[]> {
    const rows = await tx
      .select({ sub: workspaceSubscriptions, version: platformPlanVersions, plan: platformPlans })
      .from(workspaceSubscriptions)
      .innerJoin(
        platformPlanVersions,
        eq(platformPlanVersions.id, workspaceSubscriptions.planVersionId),
      )
      .innerJoin(platformPlans, eq(platformPlans.id, platformPlanVersions.planId))
      .orderBy(desc(workspaceSubscriptions.startsAt));
    return rows.map((r) => ({ ...r.sub, version: r.version, plan: r.plan }));
  }

  async insertSubscription(
    tx: Tx,
    data: Pick<
      SubscriptionRow,
      | 'workspaceId'
      | 'planVersionId'
      | 'isTrial'
      | 'periodMonths'
      | 'startsAt'
      | 'endsAt'
      | 'createdByUserId'
    >,
  ): Promise<SubscriptionRow> {
    const [row] = await tx.insert(workspaceSubscriptions).values(data).returning();
    return row;
  }

  /** Cancels subscriptions that have not started yet (replaced by an upgrade). */
  async cancelScheduled(tx: Tx, workspaceId: string, now: Date): Promise<string[]> {
    const rows = await tx
      .update(workspaceSubscriptions)
      .set({ canceledAt: now })
      .where(
        and(
          eq(workspaceSubscriptions.workspaceId, workspaceId),
          isNull(workspaceSubscriptions.canceledAt),
          gt(workspaceSubscriptions.startsAt, now),
        ),
      )
      .returning({ id: workspaceSubscriptions.id });
    return rows.map((r) => r.id);
  }

  async insertPayment(tx: Tx, data: Omit<PaymentRow, 'id' | 'createdAt'>): Promise<PaymentRow> {
    const [row] = await tx.insert(workspaceSubscriptionPayments).values(data).returning();
    return row;
  }

  async listPayments(tx: Tx, workspaceId: string): Promise<PaymentRow[]> {
    return tx
      .select()
      .from(workspaceSubscriptionPayments)
      .where(eq(workspaceSubscriptionPayments.workspaceId, workspaceId))
      .orderBy(desc(workspaceSubscriptionPayments.paidAt));
  }
}
