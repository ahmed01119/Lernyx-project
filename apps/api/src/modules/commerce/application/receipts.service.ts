import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  cairoToday,
  type ReceiptDetail,
  type ReceiptItem,
  type ReceiptSummary,
  RECEIPT_LIST_MAX,
  type rejectReceiptSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MEDIA_STORAGE, type MediaStorage } from '../../content/application/media-storage.port.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { lastDayAfter, termsOf } from '../domain/access-terms.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { BundleRepository } from '../infrastructure/bundle.repository.js';
import {
  installmentOf,
  PaymentRepository,
  type PaymentRow,
} from '../infrastructure/payment.repository.js';
import { targetOf } from '../infrastructure/sale-target.js';
import { AccessService } from './access.service.js';
import { GiftEngine } from './gift-engine.js';
import { type Given, InstallmentEngine } from './installment-engine.js';
import { ReferralEngine } from './referral-engine.js';
import { receiptFile, RECEIPT_URL_SECONDS } from './receipt-file.js';
import { StudentPlaces } from './student-places.js';
import { targetLink } from './target-link.js';

type Reject = z.output<typeof rejectReceiptSchema>;

/**
 * The team reviews receipts (M2.3). Accepting one opens its course or book, or makes the access
 * held longer; days count from the day it is accepted. A gift (M8.4)
 * opens nothing: its payer gets a code to send. The platform only warns about look-alikes: whether
 * the money arrived is for the reviewer to check in the teacher's own account.
 */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly payments: PaymentRepository,
    private readonly grants: AccessRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly places: StudentPlaces,
    private readonly access: AccessService,
    private readonly audit: AuditLogWriter,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly notifier: Notifier,
    private readonly bundles: BundleRepository,
    private readonly installments: InstallmentEngine,
    private readonly gifts: GiftEngine,
    private readonly referrals: ReferralEngine,
  ) {}

  async summary(): Promise<ReceiptSummary> {
    const { workspaceId } = actingMember();
    const pending = await this.database.transaction((tx) =>
      this.payments.countPending(tx, workspaceId),
    );
    return { pending, students: await this.access.studentUsage() };
  }

  /** Waiting receipts, oldest first; or the answered ones, newest first. */
  async list(waiting: boolean): Promise<ReceiptItem[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const rows = await this.payments.list(tx, workspaceId, waiting, RECEIPT_LIST_MAX);
      const people = await this.accounts.findMany(
        tx,
        rows.map((r) => r.payment.studentUserId),
      );
      return rows.map(({ payment, title }) => ({
        id: payment.id,
        student: person(people, payment.studentUserId),
        target: { ...targetOf(payment), title },
        pricePiasters: payment.pricePiasters,
        installment: installmentOf(payment),
        gift: payment.gift,
        method: payment.method,
        state: payment.state,
        createdAt: payment.createdAt.toISOString(),
        reviewedAt: payment.reviewedAt?.toISOString() ?? null,
      }));
    });
  }

  async detail(id: string): Promise<ReceiptDetail> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const payment = await this.payments.find(tx, workspaceId, id);
      if (!payment) throw missing();
      return this.describe(tx, payment);
    });
  }

  async approve(id: string, version: number): Promise<ReceiptDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      // One grant at a time per workspace, then the receipt itself.
      await this.grants.lockWorkspace(tx, actor.workspaceId);
      const payment = await this.waiting(tx, id, version);
      const { studentUserId } = payment;
      const target = targetOf(payment);
      if (await this.payments.referenceUsed(tx, actor.workspaceId, payment.reference)) {
        throw new AppError('RECEIPT_REFERENCE_USED', HttpStatus.CONFLICT);
      }
      if (payment.gift) {
        await this.acceptGift(tx, actor.userId, payment);
        return this.describe(tx, (await this.payments.find(tx, actor.workspaceId, id))!);
      }
      await this.places.require(tx, actor.workspaceId, studentUserId);
      // A bundle opens what was in it when it was paid for; what already lasts as long is left.
      const paid = (await this.bundles.paidItems(tx, [id]))(id);
      const opens: AccessTarget[] =
        target.kind === 'BUNDLE' ? paid : [{ kind: target.kind, id: target.id }];
      const { planId, given } = await this.open(tx, actor.userId, payment, opens);
      for (const { rowId, id: itemId } of paid) {
        const grant = given.find((g) => g.target.id === itemId);
        if (grant) await this.bundles.setPaidGrant(tx, rowId, grant.grantId);
      }
      await this.payments.answer(tx, payment, {
        state: 'APPROVED',
        installmentPlanId: planId,
        grantId: target.kind === 'BUNDLE' ? null : given[0].grantId,
        reviewedByUserId: actor.userId,
        reviewedAt: new Date(),
      });
      await this.audit.record(tx, {
        action: 'commerce.payment.approve',
        entityType: 'payment_request',
        entityId: id,
        before:
          target.kind !== 'BUNDLE' && given[0].before !== undefined
            ? { endsOn: given[0].before }
            : undefined,
        after: {
          studentUserId,
          target,
          pricePiasters: payment.pricePiasters,
          reference: payment.reference,
          installment: payment.installmentNo ?? undefined,
          ...(target.kind === 'BUNDLE'
            ? { opened: given.map(({ target: t, before, endsOn }) => ({ ...t, before, endsOn })) }
            : { grantId: given[0].grantId, endsOn: given[0].endsOn }),
        },
      });
      const titles = await this.payments.titles(tx, [payment]);
      await this.notifier.notify(tx, [studentUserId], actor.workspaceId, {
        kind: 'RECEIPT_APPROVED',
        // One last day for all of it, or none said.
        params: {
          title: titles.get(target.id) ?? '',
          endsOn: given.every((g) => g.endsOn === given[0].endsOn) ? given[0].endsOn : null,
        },
        link: target.kind === 'BUNDLE' ? '/learn/library' : targetLink(given[0].target),
      });
      await this.referrals.reward(tx, actor.userId, payment);
      return this.describe(tx, (await this.payments.find(tx, actor.workspaceId, id))!);
    });
  }

  async reject(id: string, input: Reject): Promise<ReceiptDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const payment = await this.waiting(tx, id, input.version);
      await this.payments.answer(tx, payment, {
        state: 'REJECTED',
        rejectReason: input.reason,
        reviewNote: input.note || null,
        reviewedByUserId: actor.userId,
        reviewedAt: new Date(),
      });
      await this.audit.record(tx, {
        action: 'commerce.payment.reject',
        entityType: 'payment_request',
        entityId: id,
        after: {
          studentUserId: payment.studentUserId,
          reference: payment.reference,
          reason: input.reason,
          note: input.note || null,
        },
      });
      const titles = await this.payments.titles(tx, [payment]);
      await this.notifier.notify(tx, [payment.studentUserId], actor.workspaceId, {
        kind: 'RECEIPT_REJECTED',
        params: { title: titles.get(targetOf(payment).id) ?? '', reason: input.reason },
        link: await this.gifts.paymentsPage(tx, payment.studentUserId),
      });
      return this.describe(tx, (await this.payments.find(tx, actor.workspaceId, id))!);
    });
  }

  /** A code for whoever the payer sends it to; days count from when it is used. */
  private async acceptGift(tx: Tx, actorId: string, payment: PaymentRow): Promise<void> {
    // Its last day has passed: the code would open nothing.
    if (lastDayAfter(termsOf(payment), cairoToday()) === undefined) {
      throw new AppError('PAYMENT_ADDS_NOTHING', HttpStatus.CONFLICT);
    }
    await this.gifts.make(tx, payment);
    await this.payments.answer(tx, payment, {
      state: 'APPROVED',
      reviewedByUserId: actorId,
      reviewedAt: new Date(),
    });
    const target = targetOf(payment);
    await this.audit.record(tx, {
      action: 'commerce.payment.approve',
      entityType: 'payment_request',
      entityId: payment.id,
      after: {
        studentUserId: payment.studentUserId,
        target,
        pricePiasters: payment.pricePiasters,
        reference: payment.reference,
        gift: true,
      },
    });
    const titles = await this.payments.titles(tx, [payment]);
    await this.notifier.notify(tx, [payment.studentUserId], payment.workspaceId, {
      kind: 'GIFT_READY',
      params: { title: titles.get(target.id) ?? '' },
      link: await this.gifts.paymentsPage(tx, payment.studentUserId),
    });
  }

  /** Gives what the payment is for: at once, or as its part of the price allows (M8.3). */
  private async open(
    tx: Tx,
    actorId: string,
    payment: PaymentRow,
    items: AccessTarget[],
  ): Promise<{ planId: string | null; given: Given[] }> {
    if (payment.installmentPlanId) {
      const given = await this.installments.pay(tx, actorId, payment);
      return { planId: payment.installmentPlanId, given };
    }
    if (payment.installmentNo) return this.installments.start(tx, actorId, payment, items);

    const { workspaceId, studentUserId, productId } = payment;
    const given: Given[] = [];
    for (const { kind, id } of items) {
      const target: AccessTarget = { kind, id };
      const held = await this.grants.currentFor(tx, studentUserId, target);
      const after = await this.grants.after(tx, termsOf(payment), held);
      if (!after) continue;
      const { endsOn } = after;
      if (!given.length) await this.students.enrol(tx, workspaceId, studentUserId);
      const grant = await this.grants.put(tx, held, {
        workspaceId,
        studentUserId,
        target,
        endsOn,
        source: 'RECEIPT',
        productId,
        note: null,
        grantedByUserId: actorId,
      });
      given.push({ target, grantId: grant.id, before: held?.endsOn, endsOn });
    }
    if (!given.length) throw new AppError('PAYMENT_ADDS_NOTHING', HttpStatus.CONFLICT);
    return { planId: null, given };
  }

  /** The receipt, locked, while it still waits; answered or withdrawn meanwhile is a conflict. */
  private async waiting(tx: Tx, id: string, version: number): Promise<PaymentRow> {
    const payment = await this.payments.find(tx, actingMember().workspaceId, id, true);
    if (!payment) throw missing();
    if (payment.state !== 'PENDING' || payment.version !== version) {
      throw new AppError('PAYMENT_REVIEWED', HttpStatus.CONFLICT);
    }
    return payment;
  }

  private async describe(tx: Tx, payment: PaymentRow): Promise<ReceiptDetail> {
    const target = targetOf(payment);
    const matches = await this.payments.matches(tx, payment);
    const titles = await this.payments.titles(tx, [payment, ...matches.map((m) => m.payment)]);
    const people = await this.accounts.findMany(tx, [
      payment.studentUserId,
      ...matches.map((m) => m.payment.studentUserId),
      ...(payment.reviewedByUserId ? [payment.reviewedByUserId] : []),
    ]);
    const student = people.get(payment.studentUserId);
    const holding = async (item: AccessTarget) => {
      // What the payer of a gift holds says nothing about it.
      if (payment.gift) return null;
      const held = await this.grants.currentFor(tx, payment.studentUserId, item);
      return held ? { endsOn: held.endsOn } : null;
    };
    const items: ReceiptDetail['items'] = [];
    for (const { kind, id, title } of (await this.bundles.paidItems(tx, [payment.id]))(
      payment.id,
    )) {
      items.push({ kind, id, title, held: await holding({ kind, id }) });
    }
    return {
      id: payment.id,
      student: {
        ...person(people, payment.studentUserId),
        phone: student?.phone ?? null,
        email: student?.email ?? null,
      },
      target: { ...target, title: titles.get(target.id) ?? '' },
      pricePiasters: payment.pricePiasters,
      installment: installmentOf(payment),
      gift: payment.gift,
      access: termsOf(payment),
      coupon: payment.couponCode
        ? {
            code: payment.couponCode,
            discountPiasters: payment.discountPiasters,
            issue: payment.couponIssue,
          }
        : null,
      method: payment.method,
      paidTo: payment.paidTo,
      sender: payment.sender,
      reference: payment.reference,
      imageUrl: await this.storage.fileUrl(receiptFile(payment), RECEIPT_URL_SECONDS),
      held: target.kind === 'BUNDLE' ? null : await holding({ kind: target.kind, id: target.id }),
      items,
      matches: matches.map((m) => {
        const other = targetOf(m.payment);
        return {
          id: m.payment.id,
          why: m.sameReference ? ('REFERENCE' as const) : ('IMAGE' as const),
          student: person(people, m.payment.studentUserId),
          target: { ...other, title: titles.get(other.id) ?? '' },
          state: m.payment.state,
          createdAt: m.payment.createdAt.toISOString(),
        };
      }),
      state: payment.state,
      rejectReason: payment.rejectReason,
      reviewNote: payment.reviewNote,
      reviewedBy:
        (payment.reviewedByUserId && people.get(payment.reviewedByUserId)?.fullName) || null,
      createdAt: payment.createdAt.toISOString(),
      reviewedAt: payment.reviewedAt?.toISOString() ?? null,
      version: payment.version,
    };
  }
}

function missing(): AppError {
  return new AppError('PAYMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
}

function person(people: Map<string, { id: string; fullName: string }>, id: string) {
  return { id, fullName: people.get(id)?.fullName ?? '' };
}
