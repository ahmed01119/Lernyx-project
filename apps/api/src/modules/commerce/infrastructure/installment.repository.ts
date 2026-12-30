import { Injectable } from '@nestjs/common';
import type { AccessTarget, SaleTarget } from '@edu/shared';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  installmentPlanItems,
  type InstallmentPlanRow,
  installmentPlans,
  type InstallmentRow,
  installments,
  paymentRequests,
} from './commerce.schema.js';
import { targetIds } from './sale-target.js';

const cairoToday = sql`(now() at time zone 'Africa/Cairo')::date`;

export interface PlanItem extends AccessTarget {
  /** Its last day once all is paid; null: it never ends. */
  endsOn: string | null;
}
export interface FullPlan {
  plan: InstallmentPlanRow;
  parts: InstallmentRow[];
  items: PlanItem[];
  /** Something in it is not open to the student now. */
  closed: boolean;
  /** A receipt for it waits for the team. */
  waiting: boolean;
}
export interface DuePart {
  id: string;
  workspaceId: string;
  studentUserId: string;
  kind: SaleTarget['kind'];
  targetId: string;
  title: string;
  no: number;
  parts: number;
  amountPiasters: number;
  dueOn: string;
  late: boolean;
}

/** Prices paid in parts (M8.3), in a transaction scoped to the workspace. */
@Injectable()
export class InstallmentRepository {
  async insert(
    tx: Tx,
    values: Omit<
      typeof installmentPlans.$inferInsert,
      'kind' | 'courseId' | 'bookId' | 'bundleId'
    > & { target: SaleTarget },
    parts: { amountPiasters: number; dueOn: string }[],
    items: PlanItem[],
  ): Promise<FullPlan> {
    const { target, ...fields } = values;
    const [plan] = await tx
      .insert(installmentPlans)
      .values({ ...fields, kind: target.kind, ...targetIds(target) })
      .returning();
    const { workspaceId, id: planId } = plan;
    const rows = await tx
      .insert(installments)
      .values(parts.map((p, i) => ({ ...p, no: i + 1, workspaceId, planId })))
      .returning();
    await tx.insert(installmentPlanItems).values(
      items.map(({ kind, id, endsOn }) => ({
        workspaceId,
        planId,
        courseId: kind === 'COURSE' ? id : null,
        bookId: kind === 'BOOK' ? id : null,
        endsOn,
      })),
    );
    return { plan, parts: rows, items, closed: true, waiting: false };
  }

  /** The student's plan still being paid for the target. */
  async active(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    target: SaleTarget,
  ): Promise<FullPlan | undefined> {
    const own = {
      COURSE: installmentPlans.courseId,
      BOOK: installmentPlans.bookId,
      BUNDLE: installmentPlans.bundleId,
    }[target.kind];
    const rows = await tx
      .select()
      .from(installmentPlans)
      .where(
        and(
          eq(installmentPlans.workspaceId, workspaceId),
          eq(installmentPlans.studentUserId, studentUserId),
          eq(installmentPlans.state, 'ACTIVE'),
          eq(own, target.id),
        ),
      );
    return (await this.full(tx, rows))[0];
  }

  async find(tx: Tx, workspaceId: string, id: string): Promise<FullPlan | undefined> {
    const rows = await tx
      .select()
      .from(installmentPlans)
      .where(and(eq(installmentPlans.workspaceId, workspaceId), eq(installmentPlans.id, id)))
      .for('update');
    return (await this.full(tx, rows))[0];
  }

  /** Plans being paid, or the ones finished and stopped, newest first. */
  async list(tx: Tx, workspaceId: string, active: boolean, limit: number): Promise<FullPlan[]> {
    const rows = await tx
      .select()
      .from(installmentPlans)
      .where(
        and(
          eq(installmentPlans.workspaceId, workspaceId),
          active ? eq(installmentPlans.state, 'ACTIVE') : ne(installmentPlans.state, 'ACTIVE'),
        ),
      )
      .orderBy(
        // Those owed longest first, so the limit never hides them.
        active
          ? sql`(select min(i.due_on) from installments i where i.plan_id = installment_plans.id and i.paid_at is null)`
          : desc(installmentPlans.closedAt),
      )
      .limit(limit);
    return this.full(tx, rows);
  }

  /** A student's plans being paid with every teacher (read by their own scope). */
  async ofStudent(tx: Tx, studentUserId: string): Promise<InstallmentPlanRow[]> {
    return tx
      .select()
      .from(installmentPlans)
      .where(
        and(
          eq(installmentPlans.studentUserId, studentUserId),
          eq(installmentPlans.state, 'ACTIVE'),
        ),
      )
      .orderBy(asc(installmentPlans.id));
  }

  /** The plans with their parts and what they open, in the same order. */
  async full(tx: Tx, plans: InstallmentPlanRow[]): Promise<FullPlan[]> {
    if (!plans.length) return [];
    const ids = plans.map((p) => p.id);
    const parts = await tx
      .select()
      .from(installments)
      .where(inArray(installments.planId, ids))
      .orderBy(asc(installments.no));
    const items = await tx
      .select({
        item: installmentPlanItems,
        // Names written out: Drizzle leaves the table off its columns in a select of one table.
        open: sql<boolean>`exists (
          select 1 from access_grants g
          join installment_plans p on p.id = installment_plan_items.plan_id
          where g.student_user_id = p.student_user_id and g.revoked_at is null
            and (g.course_id = installment_plan_items.course_id
              or g.book_id = installment_plan_items.book_id)
            and (g.ends_on is null or g.ends_on >= ${cairoToday}))`,
      })
      .from(installmentPlanItems)
      .where(inArray(installmentPlanItems.planId, ids))
      .orderBy(asc(installmentPlanItems.id));
    const waiting = await tx
      .select({ id: paymentRequests.installmentPlanId })
      .from(paymentRequests)
      .where(
        and(inArray(paymentRequests.installmentPlanId, ids), eq(paymentRequests.state, 'PENDING')),
      );
    return plans.map((plan) => {
      const own = items.filter((i) => i.item.planId === plan.id);
      return {
        plan,
        parts: parts.filter((p) => p.planId === plan.id),
        items: own.map(({ item }) => ({
          kind: item.courseId ? ('COURSE' as const) : ('BOOK' as const),
          id: (item.courseId ?? item.bookId)!,
          endsOn: item.endsOn,
        })),
        closed: own.some((i) => !i.open),
        waiting: waiting.some((w) => w.id === plan.id),
      };
    });
  }

  async markPaid(tx: Tx, partId: string): Promise<void> {
    await tx.update(installments).set({ paidAt: new Date() }).where(eq(installments.id, partId));
  }

  async moveDue(tx: Tx, partId: string, dueOn: string): Promise<void> {
    await tx.update(installments).set({ dueOn }).where(eq(installments.id, partId));
  }

  async update(
    tx: Tx,
    id: string,
    fields: Partial<Pick<InstallmentPlanRow, 'state' | 'closedAt' | 'closedByUserId'>> & {
      version: number;
    },
  ): Promise<void> {
    await tx.update(installmentPlans).set(fields).where(eq(installmentPlans.id, id));
  }

  /**
   * Next parts due within `before` days, or late by up to `after` days, whose receipt was not sent
   * yet; across workspaces (the worker's scope).
   */
  async dueAround(tx: Tx, before: number, after: number): Promise<DuePart[]> {
    const result = await tx.execute<{
      id: string;
      workspace_id: string;
      student: string;
      kind: SaleTarget['kind'];
      target: string;
      title: string | null;
      no: number;
      parts: number | string;
      amount: number;
      due_on: string;
      late: boolean;
    }>(sql`
      select i.id, p.workspace_id, p.student_user_id as student, p.kind::text as kind,
        coalesce(p.course_id, p.book_id, p.bundle_id) as target,
        coalesce(c.title, b.title, bu.title) as title, i.no,
        (select count(*) from installments a where a.plan_id = p.id) as parts,
        i.amount_piasters as amount, i.due_on::text as due_on, i.due_on < ${cairoToday} as late
      from installments i
      join installment_plans p on p.id = i.plan_id
      left join courses c on c.id = p.course_id
      left join books b on b.id = p.book_id
      left join bundles bu on bu.id = p.bundle_id
      where p.state = 'ACTIVE' and i.paid_at is null
        and i.due_on between ${cairoToday} - ${after}::int and ${cairoToday} + ${before}::int
        and not exists (select 1 from installments e
          where e.plan_id = i.plan_id and e.no < i.no and e.paid_at is null)
        and not exists (select 1 from payment_requests r
          where r.installment_plan_id = p.id and r.state = 'PENDING')`);
    return result.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      studentUserId: r.student,
      kind: r.kind,
      targetId: r.target,
      title: r.title ?? '',
      no: r.no,
      parts: Number(r.parts),
      amountPiasters: r.amount,
      dueOn: r.due_on,
      late: r.late,
    }));
  }
}
