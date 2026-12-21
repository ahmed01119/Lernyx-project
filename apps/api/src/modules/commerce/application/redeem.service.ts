import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessTarget,
  cairoToday,
  REDEEM_TRIES,
  REDEEM_WINDOW_MINUTES,
  type RedeemResult,
  subscriptionAllowsWrites,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { lastDayAfter, termsOf } from '../domain/access-terms.js';
import { CodeVault } from '../domain/code-vault.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { CodeRepository } from '../infrastructure/code.repository.js';
import { ProductRepository } from '../infrastructure/product.repository.js';

const tries = (name: string): RateLimit => ({
  name,
  limit: REDEEM_TRIES,
  windowSeconds: REDEEM_WINDOW_MINUTES * 60,
  code: 'CODE_TRIES_EXCEEDED',
});
const PER_ACCOUNT = tries('redeem-user');
const PER_DEVICE = tries('redeem-device');

/**
 * A student uses a prepaid code (M2.2b, D8): it opens its course or book, or makes the access they
 * hold longer. Only codes that exist nowhere count as wrong tries (five per account and per device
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
    private readonly subscriptions: SubscriptionsService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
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
          if (!found) {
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
      if (!wrong) {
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
    const batch = (await this.codes.findBatch(tx, code.batchId))!;
    const target: AccessTarget = { kind: batch.kind, id: (batch.courseId ?? batch.bookId)! };
    const item = await this.products.shown(tx, target);
    const held = await this.access.currentFor(tx, userId, target);
    const answer = (endsOn: string | null, extended: boolean): RedeemResult => ({
      target: { ...target, title: item?.title ?? '' },
      teacher,
      endsOn,
      extended,
    });

    if (code.state === 'REDEEMED') {
      // The same student sending it again (a lost answer, a second tap) sees what it opened.
      if (code.redeemedByUserId === userId && held?.id === code.grantId) {
        return answer(held.endsOn, false);
      }
      throw refuse('CODE_USED');
    }
    if (code.state === 'DISABLED') throw refuse('CODE_DISABLED');
    const today = cairoToday();
    const terms = termsOf(batch);
    if (
      (batch.redeemBy && batch.redeemBy < today) ||
      (terms.kind === 'UNTIL_DATE' && terms.until < today)
    ) {
      throw refuse('CODE_EXPIRED');
    }
    if (await this.students.isBanned(tx, workspaceId, userId)) {
      throw new AppError('STUDENT_BANNED', HttpStatus.FORBIDDEN);
    }
    if (!item?.live) throw refuse('CODE_NOT_OPEN');
    const endsOn = lastDayAfter(terms, today, held);
    if (endsOn === undefined) throw refuse('CODE_ADDS_NOTHING');
    await this.checkPlan(tx, workspaceId, userId);

    await this.students.enrol(tx, workspaceId, userId);
    const grant = held
      ? await this.access.update(tx, held.id, { endsOn, version: held.version + 1 })
      : await this.access.insert(tx, {
          workspaceId,
          studentUserId: userId,
          target,
          endsOn,
          source: 'CODE',
          productId: batch.productId,
          note: null,
          grantedByUserId: null,
        });
    await this.codes.redeemCode(tx, code, userId, grant.id);
    await this.audit.record(tx, {
      action: 'commerce.code.redeem',
      entityType: 'access_code',
      entityId: code.id,
      before: held ? { endsOn: held.endsOn } : undefined,
      after: { batchId: batch.id, tail: code.tail, target, grantId: grant.id, endsOn },
    });
    return answer(endsOn, !!held);
  }

  /** Selling stops when the plan ended (D26), and for new students when it is full (D25). */
  private async checkPlan(tx: Tx, workspaceId: string, userId: string): Promise<void> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    if (!subscriptionAllowsWrites(plan.state)) throw refuse('TEACHER_UNAVAILABLE');
    if (await this.access.isActiveStudent(tx, userId)) return;
    if ((await this.access.countActiveStudents(tx, workspaceId)) >= plan.limits.maxStudents) {
      throw refuse('TEACHER_UNAVAILABLE');
    }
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
