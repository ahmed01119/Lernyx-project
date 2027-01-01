import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  type AccessTerms,
  cairoToday,
  REDEEM_TRIES,
  REDEEM_WINDOW_MINUTES,
  type RedeemResult,
  type SaleTarget,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { termsOf } from '../domain/access-terms.js';
import { CodeVault } from '../domain/code-vault.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { CodeRepository } from '../infrastructure/code.repository.js';
import { BundleRepository } from '../infrastructure/bundle.repository.js';
import type { AccessCodeRow, AccessGrantRow } from '../infrastructure/commerce.schema.js';
import { PaymentRepository } from '../infrastructure/payment.repository.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { WrongCodes } from '../infrastructure/wrong-codes.js';
import { targetOf } from '../infrastructure/sale-target.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { GiftEngine } from './gift-engine.js';
import { StudentPlaces } from './student-places.js';

const tries = (name: string): RateLimit => ({
  name,
  limit: REDEEM_TRIES,
  windowSeconds: REDEEM_WINDOW_MINUTES * 60,
  code: 'CODE_TRIES_EXCEEDED',
});
const PER_ACCOUNT = tries('redeem-user');
const PER_DEVICE = tries('redeem-device');

/**
 * A student uses a prepaid code (M2.2b, D8), or the code of a gift (M8.4): it opens its course,
 * book or bundle, or makes the access they hold longer. Only codes that exist nowhere count as wrong tries (five per account and per device
 * in 15 minutes). A code that cannot be used now, for the plan's limit or an unpublished course,
 * is refused and stays usable.
 */
@Injectable()
export class RedeemService {
  private readonly vault: CodeVault;

  constructor(
    private readonly database: DatabaseService,
    private readonly codes: CodeRepository,
    private readonly access: AccessRepository,
    private readonly products: ProductRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly places: StudentPlaces,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
    private readonly payments: PaymentRepository,
    private readonly bundles: BundleRepository,
    private readonly gifts: GiftEngine,
    private readonly notifier: Notifier,
    private readonly wrongCodes: WrongCodes,
    @Inject(ENV) env: Env,
  ) {
    this.vault = new CodeVault(env.DATA_ENCRYPTION_KEY);
  }

  async redeem(code: string): Promise<RedeemResult> {
    const userId = currentUserId();
    const counted: [RateLimit, string][] = [];
    let wrong = false;
    try {
      const used = await this.countTry(userId, counted);
      const accessCodeHash = this.vault.hash(code);
      return await this.database.transaction(
        async (tx) => {
          if ((await this.accounts.studentGrade(tx, userId)) === undefined) {
            throw new AppError('STUDENT_ACCOUNT_REQUIRED', HttpStatus.FORBIDDEN);
          }
          const found = await this.codes.findByHash(tx, accessCodeHash);
          // On a teacher's own platform, only that teacher's codes (M2.5b).
          if (!found || !shownOnPlatform(found.workspaceId)) {
            wrong = true;
            throw new AppError('CODE_NOT_FOUND', HttpStatus.NOT_FOUND, {
              extensions: { triesLeft: REDEEM_TRIES - used },
            });
          }
          await setWorkspaceScope(tx, found.workspaceId);
          return this.use(tx, found, userId);
        },
        { userId, accessCodeHash },
      );
    } finally {
      if (wrong) await this.wrongCodes.note(requestContext.get()?.ip);
      else {
        await Promise.all(counted.map(([rule, subject]) => this.limiter.refund(rule, subject)));
      }
    }
  }

  /** The code is real: checks it can be used, gives the access and marks it used. */
  private async use(
    tx: Tx,
    found: { id: string; workspaceId: string },
    userId: string,
  ): Promise<RedeemResult> {
    const { workspaceId } = found;
    const teacher = await this.students.openWorkspace(tx, workspaceId);
    if (!teacher) throw refuse('TEACHER_UNAVAILABLE');
    // One grant at a time per workspace, then the code itself: two uses at once wait here.
    await this.access.lockWorkspace(tx, workspaceId);
    const code = (await this.codes.findCode(tx, found.id, true))!;
    const { target, title, opens, terms, redeemBy, productId, payerId } = await this.gives(
      tx,
      workspaceId,
      code,
    );
    const items: Opening[] = [];
    for (const { kind, id, rowId } of opens) {
      const shown = await this.products.shown(tx, { kind, id });
      const held = await this.access.currentFor(tx, userId, { kind, id });
      items.push({ kind, id, rowId, title: shown?.title ?? '', live: !!shown?.live, held });
    }
    const answer = (last: Map<string, string | null>, extended: boolean): RedeemResult => ({
      target: { ...target, title },
      teacher,
      endsOn: target.kind === 'BUNDLE' ? null : (last.get(target.id) ?? null),
      items:
        target.kind === 'BUNDLE'
          ? items
              .filter((i) => last.has(i.id))
              .map((i) => ({ kind: i.kind, id: i.id, title: i.title, endsOn: last.get(i.id)! }))
          : [],
      extended,
    });

    if (code.state === 'REDEEMED') {
      // The same student sending it again (a lost answer, a second tap) sees what it opened.
      const now = items.filter((i) => i.held && (!code.grantId || i.held.id === code.grantId));
      if (code.redeemedByUserId === userId && now.length) {
        return answer(new Map(now.map((i) => [i.id, i.held!.endsOn])), false);
      }
      throw refuse('CODE_USED');
    }
    if (code.state === 'DISABLED') throw refuse('CODE_DISABLED');
    const today = cairoToday();
    if ((redeemBy && redeemBy < today) || (terms.kind === 'UNTIL_DATE' && terms.until < today)) {
      throw refuse('CODE_EXPIRED');
    }
    if (await this.students.isBanned(tx, workspaceId, userId)) {
      throw new AppError('STUDENT_BANNED', HttpStatus.FORBIDDEN);
    }
    if (!items.every((i) => i.live)) throw refuse('CODE_NOT_OPEN');
    // What the student already holds for as long is left as it is.
    const gains: (Opening & { endsOn: string | null })[] = [];
    for (const i of items) {
      const after = await this.access.after(tx, terms, i.held);
      if (after) gains.push({ ...i, endsOn: after.endsOn });
    }
    if (!gains.length) throw refuse('CODE_ADDS_NOTHING');
    // The plan ended (D26), or is full for a new student (D25).
    const place = await this.places.check(tx, workspaceId, userId);
    if (place.state !== 'OK') throw refuse('TEACHER_UNAVAILABLE');

    await this.students.enrol(tx, workspaceId, userId);
    const opened = [];
    for (const { kind, id, rowId, held, endsOn } of gains) {
      const grant = await this.access.put(tx, held, {
        workspaceId,
        studentUserId: userId,
        target: { kind, id },
        endsOn,
        source: 'CODE',
        productId,
        note: null,
        grantedByUserId: null,
      });
      if (rowId) await this.bundles.setPaidGrant(tx, rowId, grant.id);
      opened.push({ kind, id, grantId: grant.id, before: held?.endsOn, endsOn });
    }
    const [first] = opened;
    await this.codes.redeemCode(tx, code, userId, target.kind === 'BUNDLE' ? null : first.grantId);
    await this.audit.record(tx, {
      action: 'commerce.code.redeem',
      entityType: 'access_code',
      entityId: code.id,
      before: gains[0].held && target.kind !== 'BUNDLE' ? { endsOn: first.before } : undefined,
      after: {
        ...(code.batchId ? { batchId: code.batchId } : { giftPaymentId: code.giftPaymentId }),
        tail: code.tail,
        target,
        ...(target.kind === 'BUNDLE'
          ? { opened }
          : { grantId: first.grantId, endsOn: first.endsOn }),
      },
    });
    if (payerId && payerId !== userId) {
      await this.notifier.notify(tx, [payerId], workspaceId, {
        kind: 'GIFT_USED',
        params: { title },
        link: await this.gifts.paymentsPage(tx, payerId),
      });
    }
    return answer(
      new Map(gains.map((g) => [g.id, g.endsOn])),
      gains.every((g) => !!g.held),
    );
  }

  /** What a code opens and for how long: as its batch says, or the payment of a gift (M8.4). */
  private async gives(tx: Tx, workspaceId: string, code: AccessCodeRow): Promise<Gives> {
    if (code.batchId) {
      const batch = (await this.codes.findBatch(tx, code.batchId))!;
      const target: AccessTarget = { kind: batch.kind, id: (batch.courseId ?? batch.bookId)! };
      return {
        target,
        title: (await this.products.shown(tx, target))?.title ?? '',
        opens: [target],
        terms: termsOf(batch),
        redeemBy: batch.redeemBy,
        productId: batch.productId,
      };
    }
    const payment = (await this.payments.find(tx, workspaceId, code.giftPaymentId!))!;
    const target = targetOf(payment);
    return {
      target,
      title: (await this.payments.titles(tx, [payment])).get(target.id) ?? '',
      opens:
        target.kind === 'BUNDLE'
          ? (await this.bundles.paidItems(tx, [payment.id]))(payment.id)
          : [{ kind: target.kind, id: target.id }],
      terms: termsOf(payment),
      redeemBy: null,
      productId: payment.productId,
      payerId: payment.studentUserId,
    };
  }

  /** Counts this try as wrong until proven otherwise; returns the higher count so far. */
  private async countTry(userId: string, counted: [RateLimit, string][]): Promise<number> {
    const sessionId = requestContext.get()?.sessionId;
    const device =
      sessionId &&
      (await this.database.transaction((tx) => this.accounts.deviceKeyOfSession(tx, sessionId)));
    let most = 0;
    for (const check of [[PER_ACCOUNT, userId], ...(device ? [[PER_DEVICE, device]] : [])] as [
      RateLimit,
      string,
    ][]) {
      most = Math.max(most, await this.limiter.hit(...check));
      counted.push(check);
    }
    return most;
  }
}

interface Opening extends AccessTarget {
  rowId?: string;
  title: string;
  live: boolean;
  /** What the student has of it now. */
  held: AccessGrantRow | undefined;
}

interface Gives {
  target: SaleTarget;
  title: string;
  /** `rowId`: of a bundle's item, in what the payment was for. */
  opens: (AccessTarget & { rowId?: string })[];
  terms: AccessTerms;
  redeemBy: string | null;
  productId: string | null;
  /** Who paid for it, when it is a gift. */
  payerId?: string;
}

type Refusal =
  | 'CODE_USED'
  | 'CODE_DISABLED'
  | 'CODE_EXPIRED'
  | 'CODE_NOT_OPEN'
  | 'CODE_ADDS_NOTHING'
  | 'TEACHER_UNAVAILABLE';

function refuse(code: Refusal): AppError {
  return new AppError(code, HttpStatus.CONFLICT);
}
