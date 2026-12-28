import { Injectable, Logger } from '@nestjs/common';
import type { Permission, WorkspaceSummary } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import {
  type PlanInForce,
  SubscriptionsService,
} from '../../billing/application/subscriptions.service.js';
import { RedisService } from '../../../redis/redis.service.js';
import { effectivePermissions } from '../domain/access-rules.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';

/** A signed-in user's access to one workspace. */
export interface ResolvedAccess {
  workspace: Omit<WorkspaceSummary, 'isOwner'>;
  memberId: string;
  isOwner: boolean;
  /** A center's teacher (M5.2). */
  isTeacher: boolean;
  permissions: Permission[];
  plan: PlanInForce;
}

const CACHE_SECONDS = 60;
const TOUCH_SECONDS = 300;

/**
 * Resolves membership and effective permissions for the workspace guard (section 10.3).
 * Results are cached in Redis for a minute under a per-workspace version: any change to members,
 * roles or the workspace status bumps the version, so stale access is not served after a change.
 */
@Injectable()
export class WorkspaceAccessService {
  private readonly logger = new Logger(WorkspaceAccessService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly redis: RedisService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /** Undefined when the workspace does not exist or the user is not an active member. */
  async resolve(workspaceId: string, userId: string): Promise<ResolvedAccess | undefined> {
    const key = await this.cacheKey(workspaceId, userId);
    if (key) {
      const cached = await this.redis.client.get(key).catch(() => null);
      if (cached) return JSON.parse(cached) as ResolvedAccess;
    }
    const access = await this.load(workspaceId, userId);
    if (access && key) {
      await this.redis.client
        .set(key, JSON.stringify(access), 'EX', CACHE_SECONDS)
        .catch(() => undefined);
    }
    return access;
  }

  /** Call after any committed change to members, roles or the workspace itself. */
  async invalidate(workspaceId: string): Promise<void> {
    await this.redis.client.incr(versionKey(workspaceId)).catch((error: unknown) => {
      // Entries still expire within CACHE_SECONDS; log so a Redis outage is visible.
      this.logger.warn(`Could not invalidate access cache of ${workspaceId}: ${String(error)}`);
    });
  }

  /** Records staff activity at most every few minutes per member (for the supervisor, D67). */
  async touch(workspaceId: string, memberId: string): Promise<void> {
    const first = await this.redis.client
      .set(`ws:seen:${memberId}`, '1', 'EX', TOUCH_SECONDS, 'NX')
      .catch(() => null);
    if (first !== 'OK') return;
    await this.database.transaction((tx) => this.repo.touchMember(tx, memberId), { workspaceId });
  }

  private async load(workspaceId: string, userId: string): Promise<ResolvedAccess | undefined> {
    return this.database.transaction(
      async (tx) => {
        const workspace = await this.repo.findWorkspace(tx, workspaceId);
        if (!workspace) return undefined;
        const member = await this.repo.findActiveMemberByUser(tx, workspaceId, userId);
        if (!member) return undefined;
        const roleIds = (await this.repo.memberRoleIds(tx, [member.id])).get(member.id) ?? [];
        const roles = await this.repo.findRolesByIds(tx, roleIds);
        return {
          workspace: {
            id: workspace.id,
            type: workspace.type,
            name: workspace.name,
            slug: workspace.slug,
            status: workspace.status,
            rejectionReason: workspace.rejectionReason,
          },
          memberId: member.id,
          isOwner: member.isOwner,
          isTeacher: member.isTeacher,
          permissions: effectivePermissions(
            member.isOwner,
            roles.map((r) => r.permissions),
            member.extraPermissions,
          ),
          plan: await this.subscriptions.planInForce(tx, workspaceId),
        };
      },
      { workspaceId, userId },
    );
  }

  private async cacheKey(workspaceId: string, userId: string): Promise<string | undefined> {
    const version = await this.redis.client.get(versionKey(workspaceId)).catch(() => undefined);
    // Without Redis, skip the cache rather than fail the request.
    if (version === undefined) return undefined;
    return `ws:access:${workspaceId}:${version ?? '0'}:${userId}`;
  }
}

const versionKey = (workspaceId: string) => `ws:ver:${workspaceId}`;
