import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  cairoToday,
  INSTALLMENT_GRACE_DAYS,
  type InstallmentPlan,
  type InstallmentTerms,
  type SaleTarget,
  splitPrice,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { addDays, columnsOf, lastDayAfter, termsOf } from '../domain/access-terms.js';
import { dueDays, lastsLonger, openUntil } from '../domain/installments.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import {
  type FullPlan,
  InstallmentRepository,
  type PlanItem,
} from '../infrastructure/installment.repository.js';
import type { PaymentRow } from '../infrastructure/payment.repository.js';
import { targetOf } from '../infrastructure/sale-target.js';

/** Access a payment gave, or found already lasting as long. */
export interface Given {
  target: AccessTarget;
  grantId: string;
  /** Its last day before; undefined when there was none. */
  before?: string | null;
  endsOn: string | null;
}

/**
 * Prices paid in parts (M8.3): starts a plan with the first accepted receipt, and moves the last
 * day of access as each part is paid. Access is an ordinary grant that ends a few days after the
 * next part is due, so nothing has to run for it to stop. Callers hold the workspace's grants lock.
 */
@Injectable()
export class InstallmentEngine {
  constructor(
    private readonly repo: InstallmentRepository,
    private readonly grants: AccessRepository,
    private readonly students: WorkspaceStudents,
  ) {}

  /** The plan the student is paying for the target; one whose access is all over does not count. */
  async active(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    target: SaleTarget,
  ): Promise<FullPlan | undefined> {
    const plan = await this.repo.active(tx, workspaceId, studentUserId, target);
    return plan && !isOver(plan) ? plan : undefined;
  }

  /** The first part was accepted. */
  async start(
    tx: Tx,
    actorId: string,
    payment: PaymentRow,
    contents: AccessTarget[],
  ): Promise<{ planId: string; given: Given[] }> {
    const { workspaceId, studentUserId, productId } = payment;
    const today = cairoToday();
    const terms = termsOf(payment);
    const items: PlanItem[] = [];
    for (const { kind, id } of contents) {
      const held = await this.grants.currentFor(tx, studentUserId, { kind, id });
      const endsOn = lastDayAfter(terms, today, held);
      if (endsOn !== undefined) items.push({ kind, id, endsOn });
    }
    if (!items.length) throw nothing();

    const target = targetOf(payment);
    // Left from a plan whose access is over: the student is buying anew.
    const old = await this.repo.active(tx, workspaceId, studentUserId, target);
    if (old) await this.close(tx, old, 'CANCELLED', actorId);

    const split: InstallmentTerms = {
      count: payment.installmentCount!,
      everyDays: payment.installmentDays!,
    };
    const amounts = splitPrice(payment.installmentTotal!, split.count);
    const plan = await this.repo.insert(
      tx,
      {
        workspaceId,
        studentUserId,
        target,
        productId,
        totalPiasters: payment.installmentTotal!,
        ...columnsOf(terms),
      },
      dueDays(today, split).map((day, i) => ({
        amountPiasters: amounts[i],
        // The receipt may have waited: no part is asked for after the access it pays for.
        dueOn: terms.kind === 'UNTIL_DATE' && day > terms.until ? terms.until : day,
      })),
      items,
    );
    await this.repo.markPaid(tx, plan.parts[0].id);
    await this.students.enrol(tx, workspaceId, studentUserId);
    return {
      planId: plan.plan.id,
      given: await this.open(tx, actorId, plan, plan.parts[1].dueOn, true),
    };
  }

  /** A later part was accepted. */
  async pay(tx: Tx, actorId: string, payment: PaymentRow): Promise<Given[]> {
    const plan = await this.repo.find(tx, payment.workspaceId, payment.installmentPlanId!);
    const next = plan && nextOf(plan);
    if (!plan || !next || next.no !== payment.installmentNo || isOver(plan)) throw nothing();
    await this.repo.markPaid(tx, next.id);
    const after = plan.parts.find((p) => p.no === next.no + 1);
    if (after) await this.repo.update(tx, plan.plan.id, { version: plan.plan.version + 1 });
    else await this.close(tx, plan, 'DONE', actorId);
    return this.open(tx, actorId, plan, after?.dueOn ?? null);
  }

  async close(
    tx: Tx,
    { plan }: FullPlan,
    state: 'DONE' | 'CANCELLED',
    actorId: string,
  ): Promise<void> {
    await this.repo.update(tx, plan.id, {
      state,
      closedAt: new Date(),
      closedByUserId: actorId,
      version: plan.version + 1,
    });
  }

  /**
   * Opens what the plan holds until a few days past `nextDue`. Never makes access shorter. Only the
   * first part brings the edition of a book on show (M9.2).
   */
  async open(
    tx: Tx,
    actorId: string,
    { plan, items }: FullPlan,
    nextDue: string | null,
    first = false,
  ): Promise<Given[]> {
    const today = cairoToday();
    const given: Given[] = [];
    for (const { kind, id, endsOn: end } of items) {
      const target: AccessTarget = { kind, id };
      const held = await this.grants.currentFor(tx, plan.studentUserId, target);
      let endsOn = openUntil(end, nextDue, today);
      if (held && first && !lastsLonger(endsOn, held.endsOn)) endsOn = held.endsOn;
      else if (held && !lastsLonger(endsOn, held.endsOn)) {
        given.push({ target, grantId: held.id, before: held.endsOn, endsOn: held.endsOn });
        continue;
      }
      // In a bundle, one course's time may be over before the others'.
      if (endsOn !== null && endsOn < today) continue;
      const grant = await this.grants.put(
        tx,
        held,
        {
          workspaceId: plan.workspaceId,
          studentUserId: plan.studentUserId,
          target,
          endsOn,
          source: 'RECEIPT',
          productId: plan.productId,
          note: null,
          grantedByUserId: actorId,
        },
        !first,
      );
      given.push({ target, grantId: grant.id, before: held?.endsOn, endsOn });
    }
    return given;
  }
}

/** The part to pay now. */
export function nextOf({ plan, parts }: FullPlan) {
  return plan.state === 'ACTIVE' ? parts.find((p) => !p.paidAt) : undefined;
}

/** Everything bought has ended, so paying more would open nothing. */
export function isOver({ items }: FullPlan): boolean {
  const today = cairoToday();
  return items.every((i) => i.endsOn !== null && i.endsOn < today);
}

export function toPlan(full: FullPlan, title: string): InstallmentPlan {
  const { plan, parts, closed, waiting } = full;
  const shown = parts.map((p) => ({
    no: p.no,
    amountPiasters: p.amountPiasters,
    dueOn: p.dueOn,
    paidAt: p.paidAt?.toISOString() ?? null,
  }));
  const next = nextOf(full);
  const late = !!next && next.dueOn < cairoToday();
  return {
    id: plan.id,
    target: { ...targetOf(plan), title },
    state: plan.state,
    totalPiasters: plan.totalPiasters,
    parts: shown,
    next: shown.find((p) => p.no === next?.no) ?? null,
    late,
    paused: late && closed,
    stopsOn: next ? addDays(next.dueOn, INSTALLMENT_GRACE_DAYS) : null,
    waiting,
    version: plan.version,
  };
}

function nothing(): AppError {
  return new AppError('PAYMENT_ADDS_NOTHING', HttpStatus.CONFLICT);
}
