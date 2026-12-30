import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { cairoToday, CODE_ALPHABET, REFERRAL_CODE_LENGTH, type ReferralState } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import type { CouponUses } from '../infrastructure/coupon.repository.js';
import type { PaymentRow } from '../infrastructure/payment.repository.js';
import { ReferralRepository, type SettledReferral } from '../infrastructure/referral.repository.js';

/** Tries at a code nobody has before giving up (never expected past one). */
const MAX_TRIES = 5;

/**
 * What a sale does for whoever invited the buyer (M8.5). Neither step ever stops the sale: an
 * invitation that means nothing is passed over in silence.
 */
@Injectable()
export class ReferralEngine {
  constructor(
    private readonly repo: ReferralRepository,
    private readonly students: WorkspaceStudents,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
  ) {}

  /** The student's code with this teacher, made the first time it is asked for. */
  async codeFor(tx: Tx, workspaceId: string, studentUserId: string): Promise<string> {
    for (let i = 0; i < MAX_TRIES; i++) {
      const code = await this.repo.codeOf(tx, workspaceId, studentUserId);
      if (code) return code;
      await this.repo.addCode(tx, workspaceId, studentUserId, makeCode());
    }
    throw new Error('Could not make a unique referral code');
  }

  /** Someone new to the teacher sent a receipt with an invitation: kept with today's reward. */
  async note(tx: Tx, workspaceId: string, friendUserId: string, code: string): Promise<void> {
    const program = await this.repo.program(tx, workspaceId);
    if (!program?.active) return;
    const inviterUserId = await this.repo.inviter(tx, workspaceId, code);
    if (!inviterUserId || inviterUserId === friendUserId) return;
    if (await this.students.standing(tx, workspaceId, friendUserId)) return;
    if ((await this.students.standing(tx, workspaceId, inviterUserId)) !== 'ACTIVE') return;
    const { kind, percent, amountPiasters, couponDays } = program;
    await this.repo.add(tx, {
      workspaceId,
      inviterUserId,
      friendUserId,
      kind,
      percent,
      amountPiasters,
      couponDays,
    });
  }

  /** The friend's first accepted receipt: the inviter gets their coupon. */
  async reward(tx: Tx, actorId: string, payment: PaymentRow): Promise<void> {
    const { workspaceId, studentUserId } = payment;
    const referral = await this.repo.waitingFor(tx, workspaceId, studentUserId);
    if (!referral) return;
    const { inviterUserId, kind, percent, amountPiasters, couponDays } = referral;
    const limit = (await this.repo.program(tx, workspaceId))?.maxRewards ?? Infinity;
    const allowed =
      (await this.students.standing(tx, workspaceId, inviterUserId)) === 'ACTIVE' &&
      (await this.repo.countRewards(tx, workspaceId, inviterUserId)) < limit;
    if (!allowed) return this.repo.settle(tx, referral.id, payment.id, null);

    const expiresOn = cairoToday(new Date(Date.now() + couponDays * 86_400_000));
    for (let i = 0; i < MAX_TRIES; i++) {
      const coupon = await this.repo.addCoupon(tx, {
        workspaceId,
        code: makeCode(),
        kind,
        percent,
        amountPiasters,
        oncePerStudent: true,
        maxUses: 1,
        expiresOn,
        ownerUserId: inviterUserId,
        createdByUserId: actorId,
      });
      if (!coupon) continue;
      await this.repo.settle(tx, referral.id, payment.id, coupon.id);
      await this.audit.record(tx, {
        action: 'commerce.referral.reward',
        entityType: 'referral',
        entityId: referral.id,
        after: { inviterUserId, friendUserId: studentUserId, couponId: coupon.id, expiresOn },
      });
      await this.notifier.notify(tx, [inviterUserId], workspaceId, {
        kind: 'REFERRAL_REWARD',
        params: { code: coupon.code, endsOn: expiresOn },
        link: '/learn/invites',
      });
      return;
    }
    throw new Error('Could not make a unique coupon');
  }
}

/** What became of an invitation. A receipt sent with the coupon uses it, unless it is refused. */
export function referralState(
  { referral, coupon }: SettledReferral,
  uses: CouponUses,
): ReferralState {
  if (!referral.paymentId) return 'WAITING';
  if (!coupon) return 'NO_REWARD';
  if (uses.accepted + uses.waiting > 0) return 'USED';
  if (!coupon.active) return 'STOPPED';
  return coupon.expiresOn && coupon.expiresOn < cairoToday() ? 'EXPIRED' : 'READY';
}

function makeCode(): string {
  let code = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}
