import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AdminPlatform,
  type decidePlatformSchema,
  OLD_ADDRESS_DAYS,
  subscriptionAllowsWrites,
  type suspendPlatformSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import type { OwnPlatformRow } from '../infrastructure/own-platform.schema.js';
import { OwnPlatformRepository } from '../infrastructure/own-platform.repository.js';
import { platformDomain, platformView } from './own-platform.service.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.port.js';
import { PlatformHostsService } from './platform-hosts.service.js';

const DAY_MS = 86_400_000;

/** The Super Admin's side of own platforms (M2.5a): requests, decisions, suspending. */
@Injectable()
export class AdminPlatformsService {
  private readonly domain: string;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: OwnPlatformRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditLogWriter,
    private readonly hosts: PlatformHostsService,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    @Inject(ENV) env: Env,
  ) {
    this.domain = platformDomain(env);
  }

  async list(state: 'pending' | 'live' | 'all'): Promise<AdminPlatform[]> {
    return this.database.transaction(async (tx) => {
      const rows = await this.repo.list(tx, state);
      return Promise.all(rows.map((r) => this.view(tx, r.platform, r.workspace)));
    });
  }

  waiting(): Promise<number> {
    return this.database.transaction((tx) => this.repo.countWaiting(tx));
  }

  async decide(
    workspaceId: string,
    input: z.output<typeof decidePlatformSchema>,
  ): Promise<AdminPlatform> {
    const touched: (string | null)[] = [];
    const answer = await this.database.transaction(async (tx) => {
      await this.repo.lockAddresses(tx);
      const row = await this.found(tx, workspaceId, input.version);
      if (row.requestState !== 'PENDING' || !row.requestName || !row.requestAddress) {
        throw new AppError('PLATFORM_NO_REQUEST', HttpStatus.CONFLICT);
      }
      touched.push(row.liveAddress, row.requestAddress);
      const now = new Date();
      const decided = { decidedAt: now, decidedByUserId: currentUserId() };
      let saved: OwnPlatformRow;
      if (input.approve) {
        const old = row.liveAddress;
        if (old && old !== row.requestAddress) {
          // Visitors of the old address are sent on for a while (D84 decision 2).
          await this.repo.hold(
            tx,
            old,
            workspaceId,
            'OLD',
            new Date(now.getTime() + OLD_ADDRESS_DAYS * DAY_MS),
          );
        }
        await this.repo.hold(tx, row.requestAddress, workspaceId, 'LIVE');
        saved = await this.repo.save(tx, workspaceId, {
          liveName: row.requestName,
          liveAddress: row.requestAddress,
          approvedAt: now,
          requestName: null,
          requestAddress: null,
          requestState: null,
          requestReason: null,
          requestedAt: null,
          requestedByUserId: null,
          ...decided,
        });
      } else {
        if (row.requestAddress !== row.liveAddress) await this.repo.release(tx, row.requestAddress);
        saved = await this.repo.save(tx, workspaceId, {
          requestState: 'REJECTED',
          requestReason: input.reason,
          ...decided,
        });
      }
      await this.audit.record(tx, {
        action: input.approve ? 'platform.approve' : 'platform.reject',
        entityType: 'workspace',
        entityId: workspaceId,
        before: { name: row.liveName, address: row.liveAddress },
        after: { name: row.requestName, address: row.requestAddress, reason: input.reason || null },
      });
      return this.view(tx, saved);
    });
    await this.hosts.forget(...touched);
    return answer;
  }

  async suspend(
    workspaceId: string,
    input: z.output<typeof suspendPlatformSchema>,
  ): Promise<AdminPlatform> {
    const answer = await this.database.transaction(async (tx) => {
      const row = await this.found(tx, workspaceId, input.version);
      if (!row.liveAddress) throw new AppError('PLATFORM_NOT_FOUND', HttpStatus.NOT_FOUND);
      const saved = await this.repo.save(
        tx,
        workspaceId,
        input.suspend
          ? {
              suspendedAt: new Date(),
              suspendedReason: input.reason,
              suspendedByUserId: currentUserId(),
            }
          : { suspendedAt: null, suspendedReason: null, suspendedByUserId: null },
      );
      await this.audit.record(tx, {
        action: input.suspend ? 'platform.suspend' : 'platform.resume',
        entityType: 'workspace',
        entityId: workspaceId,
        after: { reason: input.reason || null },
      });
      return this.view(tx, saved);
    });
    await this.hosts.forget(answer.live?.address);
    return answer;
  }

  private async found(tx: Tx, workspaceId: string, version: number): Promise<OwnPlatformRow> {
    const row = await this.repo.platform(tx, workspaceId, true);
    if (!row) throw new AppError('PLATFORM_NOT_FOUND', HttpStatus.NOT_FOUND);
    // The audit row and the address rows belong to the teacher's workspace.
    await setWorkspaceScope(tx, workspaceId);
    if (row.version !== version) throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT);
    return row;
  }

  private async view(
    tx: Tx,
    row: OwnPlatformRow,
    workspace?: { id: string; name: string; slug: string; type: 'TEACHER' | 'CENTER' },
  ): Promise<AdminPlatform> {
    const ws = workspace ?? (await this.repo.workspace(tx, row.workspaceId));
    const plan = await this.subscriptions.planInForce(tx, row.workspaceId);
    return {
      workspace: ws,
      allowed: subscriptionAllowsWrites(plan.state) && plan.limits.ownPlatform,
      ...platformView(row, this.domain, (ref) => this.photos.url(ref)),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
