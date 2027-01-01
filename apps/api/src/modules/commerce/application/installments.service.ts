import { HttpStatus, Injectable } from '@nestjs/common';
import {
  cairoToday,
  INSTALLMENT_LIST_MAX,
  type postponeInstallmentSchema,
  type StudentInstallmentPlan,
  type TeamInstallmentPlan,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { addDays } from '../domain/access-terms.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { type FullPlan, InstallmentRepository } from '../infrastructure/installment.repository.js';
import { PaymentRepository } from '../infrastructure/payment.repository.js';
import { targetOf } from '../infrastructure/sale-target.js';
import { InstallmentEngine, isOver, nextOf, toPlan } from './installment-engine.js';
import { StudentPlaces } from './student-places.js';

/** How far ahead a part of something that never ends may be moved. */
const LATEST_DAYS = 365;

/** Plans being paid (M8.3): the team follows them, gives more time or stops one. */
@Injectable()
export class InstallmentsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: InstallmentRepository,
    private readonly engine: InstallmentEngine,
    private readonly grants: AccessRepository,
    private readonly payments: PaymentRepository,
    private readonly accounts: AccountDirectory,
    private readonly students: WorkspaceStudents,
    private readonly places: StudentPlaces,
    private readonly audit: AuditLogWriter,
  ) {}

  /** Being paid, the one owed longest first; or finished and stopped ones, newest first. */
  async list(active: boolean): Promise<TeamInstallmentPlan[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      this.describe(tx, await this.repo.list(tx, workspaceId, active, INSTALLMENT_LIST_MAX)),
    );
  }

  /** The student's plans with every teacher. */
  async mine(): Promise<StudentInstallmentPlan[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        const rows = (await this.repo.ofStudent(tx, userId)).filter((r) =>
          shownOnPlatform(r.workspaceId),
        );
        const plans: StudentInstallmentPlan[] = [];
        for (const workspaceId of new Set(rows.map((r) => r.workspaceId))) {
          const teacher = await this.students.workspaceName(tx, workspaceId);
          if (!teacher) continue;
          // The rest belongs to the teacher's workspace, so it is read in its scope.
          await setWorkspaceScope(tx, workspaceId);
          const own = rows.filter((r) => r.workspaceId === workspaceId);
          const titles = await this.payments.titles(tx, own);
          for (const full of await this.repo.full(tx, own)) {
            if (isOver(full)) continue;
            const title = titles.get(targetOf(full.plan).id) ?? '';
            plans.push({ ...toPlan(full, title), teacher });
          }
        }
        return plans.sort((a, b) => (a.next?.dueOn ?? '').localeCompare(b.next?.dueOn ?? ''));
      },
      { userId },
    );
  }

  /**
   * More time for the next part. The ones after it move by as many days, and access is open again
   * until a few days past the new day.
   */
  async postpone(
    id: string,
    { dueOn, version }: z.output<typeof postponeInstallmentSchema>,
  ): Promise<TeamInstallmentPlan> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const full = await this.locked(tx, id, version);
      const next = nextOf(full);
      if (!next || isOver(full)) throw missing();
      const today = cairoToday();
      if (dueOn < today || dueOn <= next.dueOn) throw wrongDay('PAST');
      // Never past the end of what is being paid for.
      const ends = full.items.map((i) => i.endsOn).filter((d) => d !== null);
      const latest =
        ends.length === full.items.length ? ends.sort().at(-1)! : addDays(today, LATEST_DAYS);
      if (dueOn > latest) throw wrongDay('TOO_HIGH');

      const days = (Date.parse(dueOn) - Date.parse(next.dueOn)) / 86_400_000;
      for (const part of full.parts.filter((p) => !p.paidAt)) {
        const moved = addDays(part.dueOn, days);
        await this.repo.moveDue(tx, part.id, moved > latest ? latest : moved);
      }
      await this.repo.update(tx, id, { version: version + 1 });
      if (full.closed) {
        await this.places.require(tx, workspaceId, full.plan.studentUserId);
      }
      await this.engine.open(tx, userId, full, dueOn);
      await this.audit.record(tx, {
        action: 'commerce.installment.postpone',
        entityType: 'installment_plan',
        entityId: id,
        before: { no: next.no, dueOn: next.dueOn },
        after: { studentUserId: full.plan.studentUserId, no: next.no, dueOn },
      });
      return this.one(tx, id);
    });
  }

  /** Stops asking for the rest. The student keeps what is open now until its last day. */
  async cancel(id: string, version: number): Promise<TeamInstallmentPlan> {
    const { userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const full = await this.locked(tx, id, version);
      if (full.waiting) throw new AppError('INSTALLMENT_RECEIPT_WAITING', HttpStatus.CONFLICT);
      await this.engine.close(tx, full, 'CANCELLED', userId);
      await this.audit.record(tx, {
        action: 'commerce.installment.cancel',
        entityType: 'installment_plan',
        entityId: id,
        after: {
          studentUserId: full.plan.studentUserId,
          paid: full.parts.filter((p) => p.paidAt).length,
          count: full.parts.length,
        },
      });
      return this.one(tx, id);
    });
  }

  /** An active plan, with the workspace's grants locked as when a receipt is accepted. */
  private async locked(tx: Tx, id: string, version: number): Promise<FullPlan> {
    const { workspaceId } = actingMember();
    await this.grants.lockWorkspace(tx, workspaceId);
    const full = await this.repo.find(tx, workspaceId, id);
    if (!full) throw missing();
    if (full.plan.version !== version || full.plan.state !== 'ACTIVE') {
      throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
        extensions: { currentVersion: full.plan.version },
      });
    }
    return full;
  }

  private async one(tx: Tx, id: string): Promise<TeamInstallmentPlan> {
    const full = await this.repo.find(tx, actingMember().workspaceId, id);
    return (await this.describe(tx, [full!]))[0];
  }

  private async describe(tx: Tx, plans: FullPlan[]): Promise<TeamInstallmentPlan[]> {
    const titles = await this.payments.titles(
      tx,
      plans.map((p) => p.plan),
    );
    const people = await this.accounts.findMany(
      tx,
      plans.map((p) => p.plan.studentUserId),
    );
    return plans.map((full) => {
      const student = people.get(full.plan.studentUserId);
      return {
        ...toPlan(full, titles.get(targetOf(full.plan).id) ?? ''),
        student: {
          id: full.plan.studentUserId,
          fullName: student?.fullName ?? '',
          phone: student?.phone ?? null,
        },
      };
    });
  }
}

function missing(): AppError {
  return new AppError('INSTALLMENT_PLAN_NOT_FOUND', HttpStatus.NOT_FOUND);
}

function wrongDay(code: 'PAST' | 'TOO_HIGH'): AppError {
  return new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
    errors: [{ field: 'dueOn', code }],
  });
}
