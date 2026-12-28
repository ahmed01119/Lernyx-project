import { Injectable } from '@nestjs/common';
import type { PlatformPaymentMethod, ReportBucket } from '@edu/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bucketOf, type Period, periodBounds } from '../../../database/period.js';

/** A recorded payment in a period, with the plan it bought and whether it renews a paid one. */
export interface PeriodPayment {
  id: string;
  workspaceId: string;
  /** The payment's day or month. */
  at: string;
  paidAt: Date;
  piasters: number;
  method: PlatformPaymentMethod;
  reference: string | null;
  periodMonths: number | null;
  plan: { id: string; ar: string; en: string };
  /** The workspace had a paid subscription before this one. */
  renewal: boolean;
  recordedBy: string;
}

/**
 * What teachers paid the platform, for the Super Admin's reports (M4.5c-2, D95), by the paid
 * date recorded (not the day it was entered). Runs in the Super Admin's scope.
 */
@Injectable()
export class BillingFigures {
  /** Payments in the period, newest first, at most `limit`. */
  async payments(tx: Tx, p: Period, bucket: ReportBucket, limit: number): Promise<PeriodPayment[]> {
    const { start, end } = periodBounds(p);
    const result = await tx.execute<{
      id: string;
      workspace_id: string;
      at: string;
      paid_at: Date | string;
      piasters: number | string;
      method: PlatformPaymentMethod;
      reference: string | null;
      period_months: number | null;
      plan_id: string;
      name_ar: string;
      name_en: string;
      renewal: boolean;
      recorded_by: string;
    }>(sql`
      select y.id, y.workspace_id, ${bucketOf(sql`y.paid_at`, bucket)} as at, y.paid_at,
        y.amount_piasters as piasters, y.method, y.reference, s.period_months,
        pl.id as plan_id, pl.name_ar, pl.name_en, y.recorded_by_user_id as recorded_by,
        exists (
          select 1 from workspace_subscriptions e
          where e.workspace_id = s.workspace_id and not e.is_trial
            and e.id <> s.id and e.created_at < s.created_at
        ) as renewal
      from workspace_subscription_payments y
      join workspace_subscriptions s on s.id = y.subscription_id
      join platform_plan_versions v on v.id = s.plan_version_id
      join platform_plans pl on pl.id = v.plan_id
      where y.paid_at >= ${start} and y.paid_at < ${end}
      order by y.paid_at desc, y.id
      limit ${limit}`);
    return result.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      at: r.at,
      paidAt: new Date(r.paid_at),
      piasters: Number(r.piasters),
      method: r.method,
      reference: r.reference,
      periodMonths: r.period_months,
      plan: { id: r.plan_id, ar: r.name_ar, en: r.name_en },
      renewal: r.renewal,
      recordedBy: r.recorded_by,
    }));
  }
}
