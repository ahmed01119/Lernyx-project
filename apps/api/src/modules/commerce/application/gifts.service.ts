import { HttpStatus, Injectable } from '@nestjs/common';
import { cairoToday, GIFT_LIST_MAX, giftState, type TeamGift } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { CodeRepository } from '../infrastructure/code.repository.js';
import { GiftRepository } from '../infrastructure/gift.repository.js';
import { targetOf } from '../infrastructure/sale-target.js';
import { GiftEngine } from './gift-engine.js';

type Listed = Awaited<ReturnType<GiftRepository['list']>>[number];

/** The team follows gifts (M8.4): who paid, who used each, and stopping one not used yet. */
@Injectable()
export class GiftsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly gifts: GiftRepository,
    private readonly codes: CodeRepository,
    private readonly accounts: AccountDirectory,
    private readonly engine: GiftEngine,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
  ) {}

  /** Those that can still be used, or the used, stopped and expired ones; newest first. */
  async list(open: boolean): Promise<TeamGift[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      this.tell(tx, await this.gifts.list(tx, workspaceId, GIFT_LIST_MAX, { open })),
    );
  }

  /** The code stops working; giving the money back is between the teacher and the payer. */
  async stop(id: string, version: number): Promise<TeamGift> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const code = await this.codes.findCode(tx, id, true);
      if (!code?.giftPaymentId) throw new AppError('GIFT_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (code.state !== 'AVAILABLE' || code.version !== version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: code.version },
        });
      }
      await this.codes.disableCode(tx, code, userId);
      const rows = await this.gifts.list(tx, workspaceId, 1, { id });
      const [{ payment, title }] = rows;
      await this.audit.record(tx, {
        action: 'commerce.gift.stop',
        entityType: 'access_code',
        entityId: id,
        before: {
          paymentId: code.giftPaymentId,
          tail: code.tail,
          buyerUserId: payment.buyerId,
          target: targetOf(payment),
        },
      });
      await this.notifier.notify(tx, [payment.buyerId], workspaceId, {
        kind: 'GIFT_STOPPED',
        params: { title },
        link: await this.engine.paymentsPage(tx, payment.buyerId),
      });
      return (await this.tell(tx, rows))[0];
    });
  }

  private async tell(tx: Tx, rows: Listed[]): Promise<TeamGift[]> {
    const people = await this.accounts.findMany(
      tx,
      rows.flatMap(({ code, payment }) => [
        payment.buyerId,
        ...(code.redeemedByUserId ? [code.redeemedByUserId] : []),
      ]),
    );
    const today = cairoToday();
    return rows.map(({ code, payment, title }) => {
      const buyer = people.get(payment.buyerId);
      const usedBy = code.redeemedByUserId;
      return {
        id: code.id,
        buyer: {
          id: payment.buyerId,
          fullName: buyer?.fullName ?? '',
          phone: buyer?.phone ?? null,
        },
        target: { ...targetOf(payment), title },
        pricePiasters: payment.pricePiasters,
        tail: code.tail,
        state: giftState(code.state, payment.accessUntil, today),
        usedBy: usedBy ? { id: usedBy, fullName: people.get(usedBy)?.fullName ?? '' } : null,
        usedAt: code.redeemedAt?.toISOString() ?? null,
        createdAt: code.createdAt.toISOString(),
        version: code.version,
      };
    });
  }
}
