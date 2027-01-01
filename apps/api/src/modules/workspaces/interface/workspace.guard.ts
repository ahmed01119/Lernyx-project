import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { subscriptionAllowsWrites, type ErrorCode, type Permission } from '@edu/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { WorkspaceAccessService } from '../application/workspace-access.service.js';

export const WORKSPACE_HEADER = 'x-workspace-id';
/** Metadata key set by @RequirePermission(). */
export const REQUIRED_PERMISSIONS = 'workspace:required-permissions';
/** Metadata key set by @RequireAnyPermission(). */
export const ANY_PERMISSION = 'workspace:any-permission';
/** Metadata key set by @RequireActivePlan(). */
export const REQUIRES_ACTIVE_PLAN = 'workspace:requires-active-plan';

const STATUS_ERRORS: Partial<Record<string, ErrorCode>> = {
  PENDING_APPROVAL: 'WORKSPACE_PENDING_APPROVAL',
  REJECTED: 'WORKSPACE_REJECTED',
  SUSPENDED: 'WORKSPACE_SUSPENDED',
};

const uuid = z.uuid();

/**
 * Second guard of the pipeline (section 10.3), after AuthGuard: membership, workspace status,
 * then permissions. A workspace the user is not a member of answers 404, so ids cannot be probed.
 */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: WorkspaceAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const store = requestContext.get();
    if (!store?.userId) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);

    const header = context.switchToHttp().getRequest<Request>().header(WORKSPACE_HEADER);
    if (!header || !uuid.safeParse(header).success) {
      throw new AppError('WORKSPACE_REQUIRED', HttpStatus.BAD_REQUEST);
    }

    const access = await this.access.resolve(header, store.userId);
    if (!access) throw new AppError('WORKSPACE_NOT_FOUND', HttpStatus.NOT_FOUND);
    const statusError = STATUS_ERRORS[access.workspace.status];
    if (statusError) throw new AppError(statusError, HttpStatus.FORBIDDEN);

    const required =
      this.reflector.getAllAndOverride<Permission[] | undefined>(REQUIRED_PERMISSIONS, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const held = new Set<string>(access.permissions);
    const missing = required.filter((p) => !held.has(p));
    if (missing.length > 0) {
      throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN, { extensions: { missing } });
    }

    const oneOf = this.reflector.getAllAndOverride<Permission[] | undefined>(ANY_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (oneOf && !oneOf.some((p) => held.has(p))) {
      throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN, {
        extensions: { missing: oneOf },
      });
    }

    // Plan layer (D26): after the grace period, nothing new can be added or sold.
    const needsPlan = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRES_ACTIVE_PLAN, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (needsPlan && !subscriptionAllowsWrites(access.plan.state)) {
      throw new AppError('SUBSCRIPTION_INACTIVE', HttpStatus.FORBIDDEN, {
        extensions: { subscriptionState: access.plan.state },
      });
    }

    store.workspaceId = access.workspace.id;
    store.memberId = access.memberId;
    store.permissions = access.permissions;
    store.workspaceType = access.workspace.type;
    // Cached entries from before M5.2 have no flag: not a teacher.
    store.isTeacher = access.isTeacher ?? false;
    if (!access.isOwner) await this.access.touch(access.workspace.id, access.memberId);
    return true;
  }
}
