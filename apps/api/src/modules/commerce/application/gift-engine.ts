import { Inject, Injectable } from '@nestjs/common';
import { cairoToday, formatCode, giftState, type PaymentGift } from '@edu/shared';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { Tx } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { CodeVault } from '../domain/code-vault.js';
import { GiftRepository } from '../infrastructure/gift.repository.js';
import type { PaymentRow } from '../infrastructure/payment.repository.js';

/** Tries at a code nobody has before giving up (never expected past one). */
const MAX_TRIES = 5;

/** The code of a gift (M8.4): made when its receipt is accepted, shown to its payer alone. */
@Injectable()
export class GiftEngine {
  private readonly vault: CodeVault;

  constructor(
    private readonly gifts: GiftRepository,
    private readonly accounts: AccountDirectory,
    @Inject(ENV) env: Env,
  ) {
    this.vault = new CodeVault(env.DATA_ENCRYPTION_KEY);
  }

  async make(tx: Tx, payment: Pick<PaymentRow, 'id' | 'workspaceId'>): Promise<void> {
    for (let i = 0; i < MAX_TRIES; i++) {
      const code = this.vault.make();
      const made = await this.gifts.insert(tx, payment.workspaceId, payment.id, {
        codeHash: this.vault.hash(code),
        codeSealed: this.vault.seal(code),
        tail: code.slice(-4),
      });
      if (made) return;
    }
    throw new Error('Could not make a unique gift code');
  }

  /** What each of the payer's payments is as a gift; null for one they bought for themselves. */
  async told(tx: Tx, payments: PaymentRow[]): Promise<(p: PaymentRow) => PaymentGift | null> {
    const codes = await this.gifts.ofPayments(
      tx,
      payments.filter((p) => p.gift).map((p) => p.id),
    );
    const found = new Map(codes.map((c) => [c.giftPaymentId, c]));
    return (p) => {
      if (!p.gift) return null;
      const row = found.get(p.id);
      if (!row) return { state: null, code: null, usedAt: null };
      const state = giftState(row.state, p.accessUntil, cairoToday());
      return {
        state,
        code: state === 'READY' ? formatCode(this.vault.open(row.codeSealed)) : null,
        usedAt: row.redeemedAt?.toISOString() ?? null,
      };
    };
  }

  /** Where a payer follows their payments: a parent has no student area. */
  async paymentsPage(tx: Tx, userId: string): Promise<string> {
    const student = (await this.accounts.studentGrade(tx, userId)) !== undefined;
    return student ? '/learn/payments' : '/family/payments';
  }
}
