import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type EarnedCoupon,
  REFERRAL_LIST_MAX,
  type ReferralBoard,
  type ReferralProgram,
  type StudentInvite,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import type { ReferralProgramRow } from '../infrastructure/commerce.schema.js';
import { CouponRepository, type CouponUses } from '../infrastructure/coupon.repository.js';
import { ReferralRepository, type SettledReferral } from '../infrastructure/referral.repository.js';
import { discountOf } from './coupon-check.js';
import { ReferralEngine, referralState } from './referral-engine.js';

/** Referrals (M8.5): the teacher's settings and list, and each student's own links and coupons. */
@Injectable()
export class ReferralsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReferralRepository,
    private readonly coupons: CouponRepository,
    private readonly grants: AccessRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly engine: ReferralEngine,
    private readonly audit: AuditLogWriter,
  ) {}

  async board(): Promise<ReferralBoard> {
    return this.database.transaction((tx) => this.all(tx));
  }

  /** Friends who already sent a receipt keep the reward that was in force then. */
  async save({ version, discount, ...rest }: ReferralProgram): Promise<ReferralBoard> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const before = await this.repo.program(tx, workspaceId);
      const fields = {
        ...rest,
        kind: discount.kind,
        percent: discount.kind === 'PERCENT' ? discount.percent : null,
        amountPiasters: discount.kind === 'AMOUNT' ? discount.amountPiasters : null,
      };
      if (!(await this.repo.saveProgram(tx, workspaceId, fields, version))) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: before?.version ?? 0 },
        });
      }
      const after = (await this.repo.program(tx, workspaceId))!;
      await this.audit.record(tx, {
        action: 'commerce.referral.program',
        entityType: 'referral_program',
        entityId: after.id,
        before: before && toProgram(before),
        after: toProgram(after),
      });
      return this.all(tx);
    });
  }

  /** Stops an inviter's coupon while no receipt was sent with it. */
  async stop(id: string): Promise<ReferralBoard> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      // With receipts: one sent with the coupon at this moment is looked at before or after.
      await this.grants.lockWorkspace(tx, workspaceId);
      const [row] = await this.repo.list(tx, workspaceId, 1, { id });
      if (!row?.coupon) throw new AppError('REFERRAL_NOT_FOUND', HttpStatus.NOT_FOUND);
      const { coupon, referral } = row;
      const uses = await this.coupons.uses(tx, workspaceId, [coupon.id]);
      if (referralState(row, uses(coupon.id)) !== 'READY') {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: coupon.version },
        });
      }
      await this.coupons.update(tx, coupon.id, {
        maxUses: coupon.maxUses,
        expiresOn: coupon.expiresOn,
        active: false,
        version: coupon.version + 1,
      });
      await this.audit.record(tx, {
        action: 'commerce.referral.stop',
        entityType: 'referral',
        entityId: id,
        before: { inviterUserId: referral.inviterUserId, couponId: coupon.id },
      });
      return this.all(tx);
    });
  }

  /** The signed-in student's teachers who offer it, or whose coupons they have earned. */
  async mine(): Promise<StudentInvite[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        const found: StudentInvite[] = [];
        if ((await this.accounts.studentGrade(tx, userId)) === undefined) return found;
        const ids = (await this.repo.teachersOf(tx, userId)).filter((id) => shownOnPlatform(id));
        for (const workspaceId of ids) {
          const teacher = await this.students.openWorkspace(tx, workspaceId);
          if (!teacher) continue;
          await setWorkspaceScope(tx, workspaceId);
          const invite = await this.withTeacher(tx, workspaceId, userId, teacher);
          if (invite.offer || invite.coupons.length || invite.waiting) found.push(invite);
        }
        return found.sort((a, b) => a.teacher.name.localeCompare(b.teacher.name, 'ar'));
      },
      { userId },
    );
  }

  private async withTeacher(
    tx: Tx,
    workspaceId: string,
    userId: string,
    teacher: { slug: string; name: string },
  ): Promise<StudentInvite> {
    const rows = await this.repo.list(tx, workspaceId, REFERRAL_LIST_MAX, {
      inviterUserId: userId,
    });
    const usesOf = await this.uses(tx, workspaceId, rows);
    const program = await this.repo.program(tx, workspaceId);
    const offered =
      program?.active && (await this.students.standing(tx, workspaceId, userId)) === 'ACTIVE';
    const earned = await this.repo.countRewards(tx, workspaceId, userId);
    return {
      teacher,
      offer: offered
        ? {
            code: await this.engine.codeFor(tx, workspaceId, userId),
            discount: discountOf(program),
            couponDays: program.couponDays,
            left: program.maxRewards === null ? null : Math.max(0, program.maxRewards - earned),
          }
        : null,
      joined: rows.filter((r) => r.referral.paymentId).length,
      waiting: rows.filter((r) => !r.referral.paymentId).length,
      coupons: rows.flatMap((r) =>
        r.coupon
          ? [
              {
                code: r.coupon.code,
                discount: discountOf(r.coupon),
                expiresOn: r.coupon.expiresOn!,
                state: referralState(r, usesOf(r)) as EarnedCoupon['state'],
              },
            ]
          : [],
      ),
    };
  }

  private async all(tx: Tx): Promise<ReferralBoard> {
    const { workspaceId } = actingMember();
    const program = await this.repo.program(tx, workspaceId);
    const rows = await this.repo.list(tx, workspaceId, REFERRAL_LIST_MAX);
    const usesOf = await this.uses(tx, workspaceId, rows);
    const people = await this.accounts.findMany(
      tx,
      rows.flatMap(({ referral: r }) => [r.inviterUserId, r.friendUserId]),
    );
    const person = (id: string) => ({ id, fullName: people.get(id)?.fullName ?? '' });
    return {
      program: program ? toProgram(program) : null,
      items: rows.map((row) => ({
        id: row.referral.id,
        inviter: person(row.referral.inviterUserId),
        friend: person(row.referral.friendUserId),
        discount: discountOf(row.referral),
        state: referralState(row, usesOf(row)),
        expiresOn: row.coupon?.expiresOn ?? null,
        createdAt: row.referral.createdAt.toISOString(),
      })),
    };
  }

  private async uses(
    tx: Tx,
    workspaceId: string,
    rows: SettledReferral[],
  ): Promise<(row: SettledReferral) => CouponUses> {
    const uses = await this.coupons.uses(
      tx,
      workspaceId,
      rows.flatMap((r) => (r.coupon ? [r.coupon.id] : [])),
    );
    return (row) => uses(row.coupon?.id ?? '');
  }
}

function toProgram(row: ReferralProgramRow): ReferralProgram {
  const { active, couponDays, maxRewards, version } = row;
  return { active, discount: discountOf(row), couponDays, maxRewards, version };
}
