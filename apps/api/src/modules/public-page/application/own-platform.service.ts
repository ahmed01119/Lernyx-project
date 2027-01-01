import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AddressCheck,
  LOGO_MAX_BYTES,
  type OwnPlatform,
  type ownPlatformSchema,
  type OwnPlatformState,
  platformAddressSchema,
  type PlatformColor,
  type PlatformRequest,
  subscriptionAllowsWrites,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { readLogo } from '../domain/logo-image.js';
import type { OwnPlatformRow } from '../infrastructure/own-platform.schema.js';
import { OwnPlatformRepository } from '../infrastructure/own-platform.repository.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.port.js';
import { platformDomain, PlatformHostsService } from './platform-hosts.service.js';

export { platformDomain };

type Input = z.output<typeof ownPlatformSchema>;

/** What both the owner and the Super Admin see of a row; shared by the two services. */
export function platformView(
  row: OwnPlatformRow | undefined,
  domain: string,
  logoUrl: (ref: string) => string,
) {
  const live =
    row?.liveName && row.liveAddress
      ? { name: row.liveName, address: row.liveAddress, host: `${row.liveAddress}.${domain}` }
      : null;
  const request: PlatformRequest | null =
    row?.requestState && row.requestName && row.requestAddress && row.requestedAt
      ? {
          name: row.requestName,
          address: row.requestAddress,
          state: row.requestState as PlatformRequest['state'],
          reason: row.requestReason,
          at: row.requestedAt.toISOString(),
        }
      : null;
  let state: OwnPlatformState = 'NONE';
  if (row?.suspendedAt) state = 'SUSPENDED';
  else if (live) state = 'LIVE';
  else if (request) state = request.state;
  return {
    state,
    live,
    request,
    color: (row?.color ?? 'red') as PlatformColor,
    logoUrl: row?.logoRef ? logoUrl(row.logoRef) : null,
    suspendedReason: row?.suspendedReason ?? null,
    domain,
    version: row?.version ?? 0,
  };
}

/**
 * The owner's side of a teacher's own platform (M2.5a, D84): the form, the logo, and the request
 * to the Super Admin. The colour and the logo change at once; a name or address waits for review.
 */
@Injectable()
export class OwnPlatformService {
  private readonly logger = new Logger(OwnPlatformService.name);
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

  async get(): Promise<OwnPlatform> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      this.view(tx, workspaceId, await this.repo.platform(tx, workspaceId)),
    );
  }

  /** Whether an address can be asked for, as the owner types it. */
  async check(raw: string): Promise<AddressCheck> {
    const parsed = platformAddressSchema.safeParse(raw);
    if (!parsed.success) {
      return { address: raw, available: false, reason: parsed.error.issues[0].message };
    }
    const { workspaceId } = actingMember();
    const address = parsed.data;
    const free = await this.database.transaction((tx) => this.isFree(tx, address, workspaceId));
    return { address, available: free, reason: free ? null : 'TAKEN' };
  }

  async save(input: Input): Promise<OwnPlatform> {
    const { workspaceId, userId } = actingMember();
    const answer = await this.database.transaction(async (tx) => {
      await this.mustBeAllowed(tx, workspaceId);
      await this.repo.lockAddresses(tx);
      const row = await this.repo.platform(tx, workspaceId, true);
      if ((row?.version ?? 0) !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: row?.version ?? 0 },
        });
      }
      if (row?.suspendedAt) throw new AppError('PLATFORM_SUSPENDED', HttpStatus.CONFLICT);
      if (!row?.liveAddress && !row?.logoRef) {
        throw new AppError('PLATFORM_LOGO_NEEDED', HttpStatus.UNPROCESSABLE_ENTITY);
      }

      const sameAsLive = row?.liveName === input.name && row.liveAddress === input.address;
      const now = new Date();
      // The address asked for before, if it is not the one being asked for now, is given back.
      const asked = row?.requestState === 'PENDING' ? row.requestAddress : null;
      if (asked && asked !== input.address && asked !== row?.liveAddress) {
        await this.repo.release(tx, asked);
      }

      let saved: OwnPlatformRow;
      if (sameAsLive) {
        // Back to what is live: only the colour changes, and any waiting change is dropped.
        saved = await this.repo.save(tx, workspaceId, {
          color: input.color,
          ...NO_REQUEST,
        });
      } else {
        if (input.address !== row?.liveAddress) {
          if (!(await this.isFree(tx, input.address, workspaceId))) {
            throw new AppError('PLATFORM_ADDRESS_TAKEN', HttpStatus.CONFLICT, {
              errors: [{ field: 'address', code: 'TAKEN' }],
            });
          }
          await this.repo.hold(tx, input.address, workspaceId, 'REQUESTED');
        }
        saved = await this.repo.save(tx, workspaceId, {
          color: input.color,
          requestName: input.name,
          requestAddress: input.address,
          requestState: 'PENDING',
          requestReason: null,
          requestedAt: now,
          requestedByUserId: userId,
        });
      }
      await this.audit.record(tx, {
        action: sameAsLive ? 'platform.color' : 'platform.request',
        entityType: 'workspace',
        entityId: workspaceId,
        before: row
          ? { name: row.liveName, address: row.liveAddress, color: row.color }
          : undefined,
        after: sameAsLive
          ? { color: input.color }
          : { name: input.name, address: input.address, color: input.color },
      });
      return this.view(tx, workspaceId, saved);
    });
    // The colour shows on the live platform at once.
    await this.hosts.forget(answer.live?.address);
    return answer;
  }

  /** Replaces the logo with an uploaded square picture; shown at once. */
  async setLogo(bytes: Uint8Array): Promise<OwnPlatform> {
    if (bytes.length > LOGO_MAX_BYTES) {
      throw new AppError('PHOTO_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
        extensions: { limitBytes: LOGO_MAX_BYTES },
      });
    }
    const { workspaceId } = actingMember();
    await this.database.transaction((tx) => this.mustBeAllowed(tx, workspaceId));
    const logo = await readLogo(bytes);
    if (!logo) throw new AppError('PLATFORM_LOGO_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    const ref = await this.photos.save(workspaceId, logo, 'image/png');
    let old: string | null = null;
    try {
      const answer = await this.database.transaction(async (tx) => {
        const row = await this.repo.platform(tx, workspaceId, true);
        if (row?.suspendedAt) throw new AppError('PLATFORM_SUSPENDED', HttpStatus.CONFLICT);
        old = row?.logoRef ?? null;
        const saved = await this.repo.save(tx, workspaceId, { logoRef: ref });
        await this.audit.record(tx, {
          action: 'platform.logo',
          entityType: 'workspace',
          entityId: workspaceId,
          before: { logo: old !== null },
          after: { logo: true },
        });
        return this.view(tx, workspaceId, saved);
      });
      await this.hosts.forget(answer.live?.address);
      if (old) {
        await this.photos.remove(old).catch((error: unknown) => {
          this.logger.warn(`Could not remove old logo ${old}: ${String(error)}`);
        });
      }
      return answer;
    } catch (error) {
      await this.photos.remove(ref);
      throw error;
    }
  }

  private async mustBeAllowed(tx: Tx, workspaceId: string): Promise<void> {
    if (!(await this.allowed(tx, workspaceId))) {
      throw new AppError('PLATFORM_NOT_ALLOWED', HttpStatus.FORBIDDEN);
    }
  }

  private async allowed(tx: Tx, workspaceId: string): Promise<boolean> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    return subscriptionAllowsWrites(plan.state) && plan.limits.ownPlatform;
  }

  /**
   * Free, or already this workspace's. Another teacher's page address stays theirs, and an
   * address given up by someone else is free only once its forwarding time is over.
   */
  private async isFree(tx: Tx, address: string, workspaceId: string): Promise<boolean> {
    if (await this.repo.slugOwner(tx, address, workspaceId)) return false;
    const holder = await this.repo.holder(tx, address);
    if (!holder || holder.workspaceId === workspaceId) return true;
    return holder.kind === 'OLD' && holder.until !== null && holder.until <= new Date();
  }

  private async view(tx: Tx, workspaceId: string, row: OwnPlatformRow | undefined) {
    const workspace = await this.repo.workspace(tx, workspaceId);
    return {
      allowed: await this.allowed(tx, workspaceId),
      ...platformView(row, this.domain, (ref) => this.photos.url(ref)),
      suggested: { name: workspace.name, address: workspace.slug },
    };
  }
}

const NO_REQUEST = {
  requestName: null,
  requestAddress: null,
  requestState: null,
  requestReason: null,
  requestedAt: null,
  requestedByUserId: null,
} as const;
