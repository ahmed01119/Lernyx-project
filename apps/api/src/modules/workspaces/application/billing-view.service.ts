import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  GiB,
  usageLevel,
  type AdminWorkspaceBilling,
  type PlanLimits,
  type recordSubscriptionSchema,
  type UsageItem,
  type WorkspaceBilling,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { BRANCH_USAGE, type BranchUsage } from './branch-usage.port.js';
import { STUDENT_USAGE, type StudentUsage } from './student-usage.port.js';
import { MEDIA_USAGE, type MediaUsage } from './media-usage.port.js';
import { WorkspaceAccessService } from './workspace-access.service.js';

/**
 * Subscription plus usage for one workspace. Usage is counted here (students and staff are
 * workspace data); plans and subscriptions come from platform billing.
 */
@Injectable()
export class BillingViewService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly access: WorkspaceAccessService,
    @Inject(MEDIA_USAGE) private readonly media: MediaUsage,
    @Inject(STUDENT_USAGE) private readonly students: StudentUsage,
    @Inject(BRANCH_USAGE) private readonly branches: BranchUsage,
  ) {}

  /** The owner's view, in the workspace scope of the request. */
  async forWorkspace(workspaceId: string): Promise<WorkspaceBilling> {
    return this.database.transaction((tx) => this.view(tx, workspaceId));
  }

  /** The Super Admin's view, with every subscription and payment. */
  async forAdmin(workspaceId: string): Promise<AdminWorkspaceBilling> {
    return this.database.transaction(async (tx) => {
      if (!(await this.repo.findWorkspace(tx, workspaceId))) {
        throw new AppError('WORKSPACE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const overview = await this.subscriptions.overview(tx, workspaceId);
      return {
        ...(await this.view(tx, workspaceId)),
        history: overview.history,
        payments: await this.subscriptions.payments(tx, workspaceId),
      };
    });
  }

  async record(
    workspaceId: string,
    input: z.output<typeof recordSubscriptionSchema>,
  ): Promise<AdminWorkspaceBilling> {
    await this.database.transaction(async (tx) => {
      const workspace = await this.repo.findWorkspace(tx, workspaceId);
      if (!workspace) throw new AppError('WORKSPACE_NOT_FOUND', HttpStatus.NOT_FOUND);
      // Audit rows belong to the workspace that paid.
      await setWorkspaceScope(tx, workspaceId);
      await this.subscriptions.record(tx, workspaceId, workspace.type, input);
    });
    // Limits and plan state are part of the cached access.
    await this.access.invalidate(workspaceId);
    return this.forAdmin(workspaceId);
  }

  private async view(tx: Tx, workspaceId: string): Promise<WorkspaceBilling> {
    const workspace = await this.repo.findWorkspace(tx, workspaceId);
    const overview = await this.subscriptions.overview(tx, workspaceId);
    const limits: PlanLimits = overview.limits;
    return {
      state: overview.state,
      current: overview.current,
      next: overview.next,
      usage: {
        students: usage(
          await this.students.countActiveStudents(tx, workspaceId),
          limits.maxStudents,
        ),
        assistants: usage(await this.repo.countStaff(tx, workspaceId), limits.maxAssistants),
        storageGb: usage(
          // Two decimals: small files still show as used.
          Math.round(((await this.media.usedBytes(tx, workspaceId)) / GiB) * 100) / 100,
          limits.maxStorageGb,
        ),
        ...(workspace?.type === 'CENTER'
          ? {
              branches: usage(
                await this.branches.countOpenBranches(tx, workspaceId),
                limits.maxBranches,
              ),
              teachers: usage(
                await this.repo.countTeacherSeats(tx, workspaceId),
                limits.maxTeachers,
              ),
            }
          : {}),
      },
    };
  }
}

function usage(used: number, limit: number): UsageItem {
  return { used, limit, level: usageLevel(used, limit) };
}
