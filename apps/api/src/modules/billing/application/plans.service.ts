import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  createPlanSchema,
  planVersionSchema,
  PlanSummary,
  updatePlanSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import type { PlanRow, PlanVersionRow } from '../infrastructure/billing.schema.js';
import { BillingRepository } from '../infrastructure/billing.repository.js';

/**
 * Plans created by the Super Admin (D25, D27). Changing limits or prices creates a new version;
 * running subscriptions keep the version they bought until they end (W7).
 */
@Injectable()
export class PlansService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BillingRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(): Promise<PlanSummary[]> {
    return this.database.transaction(async (tx) => {
      const plans = await this.repo.listPlans(tx);
      const active = await this.repo.activeSubscriptionCounts(tx);
      return plans.map(({ plan, version }) => toSummary(plan, version, active.get(plan.id) ?? 0));
    });
  }

  async create(input: z.output<typeof createPlanSchema>): Promise<PlanSummary> {
    try {
      return await this.database.transaction(async (tx) => {
        const plan = await this.repo.insertPlan(tx, {
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          sortOrder: input.sortOrder,
          audience: input.audience,
        });
        const version = await this.addVersion(tx, plan, 1, input);
        await this.audit.record(tx, {
          action: 'plan.create',
          entityType: 'platform_plan',
          entityId: plan.id,
          after: { code: plan.code, version: versionData(version) },
        });
        return toSummary(plan, version, 0);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'code', code: 'TAKEN' }],
        });
      }
      throw error;
    }
  }

  async update(id: string, input: z.output<typeof updatePlanSchema>): Promise<PlanSummary> {
    await this.database.transaction(async (tx) => {
      const { plan } = await this.found(tx, id);
      await this.repo.updatePlan(tx, id, input);
      await this.audit.record(tx, {
        action: 'plan.update',
        entityType: 'platform_plan',
        entityId: id,
        before: { nameAr: plan.nameAr, nameEn: plan.nameEn, isActive: plan.isActive },
        after: input,
      });
    });
    return this.summary(id);
  }

  /** New limits and prices for future subscriptions. */
  async newVersion(id: string, input: z.output<typeof planVersionSchema>): Promise<PlanSummary> {
    await this.database.transaction(async (tx) => {
      const { plan, version } = await this.found(tx, id);
      const next = await this.addVersion(tx, plan, version.version + 1, input);
      await this.audit.record(tx, {
        action: 'plan.version.create',
        entityType: 'platform_plan',
        entityId: id,
        before: versionData(version),
        after: versionData(next),
      });
    });
    return this.summary(id);
  }

  private async summary(id: string): Promise<PlanSummary> {
    return (await this.list()).find((p) => p.id === id)!;
  }

  private async found(tx: Tx, id: string) {
    const found = await this.repo.findPlan(tx, id);
    if (!found) throw new AppError('PLAN_NOT_FOUND', HttpStatus.NOT_FOUND);
    return found;
  }

  private addVersion(
    tx: Tx,
    plan: PlanRow,
    version: number,
    input: z.output<typeof planVersionSchema>,
  ): Promise<PlanVersionRow> {
    if (plan.isTrial !== (input.trialMonths !== undefined)) {
      // A trial needs a length; a paid plan's length is the period bought.
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'trialMonths', code: plan.isTrial ? 'REQUIRED' : 'INVALID' }],
      });
    }
    return this.repo.insertVersion(tx, {
      planId: plan.id,
      version,
      maxStudents: input.maxStudents,
      maxStorageGb: input.maxStorageGb,
      maxAssistants: input.maxAssistants,
      ownPlatform: input.ownPlatform,
      // Only centers have branches (D96).
      maxBranches: plan.audience === 'CENTER' ? input.maxBranches : 0,
      maxTeachers: plan.audience === 'CENTER' ? input.maxTeachers : 0,
      trialMonths: input.trialMonths ?? null,
      prices: input.prices,
      createdByUserId: requestContext.get()?.userId ?? null,
    });
  }
}

function versionData(v: PlanVersionRow) {
  return {
    version: v.version,
    maxStudents: v.maxStudents,
    maxStorageGb: v.maxStorageGb,
    maxAssistants: v.maxAssistants,
    ownPlatform: v.ownPlatform,
    maxBranches: v.maxBranches,
    maxTeachers: v.maxTeachers,
    trialMonths: v.trialMonths,
    prices: v.prices,
  };
}

function toSummary(plan: PlanRow, version: PlanVersionRow, active: number): PlanSummary {
  return {
    id: plan.id,
    code: plan.code,
    nameAr: plan.nameAr,
    nameEn: plan.nameEn,
    isTrial: plan.isTrial,
    isActive: plan.isActive,
    audience: plan.audience,
    sortOrder: plan.sortOrder,
    version: version.version,
    versionId: version.id,
    limits: {
      maxStudents: version.maxStudents,
      maxStorageGb: version.maxStorageGb,
      maxAssistants: version.maxAssistants,
      ownPlatform: version.ownPlatform,
      maxBranches: version.maxBranches,
      maxTeachers: version.maxTeachers,
    },
    trialMonths: version.trialMonths,
    prices: version.prices,
    activeSubscriptions: active,
  };
}
