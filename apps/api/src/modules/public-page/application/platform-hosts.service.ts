import { Inject, Injectable } from '@nestjs/common';
import {
  type PlatformColor,
  type PlatformHost,
  RESERVED_PLATFORM_ADDRESSES,
  subscriptionAllowsWrites,
} from '@edu/shared';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { RedisService } from '../../../redis/redis.service.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { OwnPlatformRepository } from '../infrastructure/own-platform.repository.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.port.js';

/** The platform's own domain, from the web app's address: `lernova.com`, `localhost:4200`. */
export const platformDomain = (env: Env) => new URL(env.APP_URL).host;

/**
 * How long an answer is kept. Changes made here drop it at once; a plan that runs out shows within
 * this time.
 */
export const PLATFORM_HOST_SECONDS = 60;
const LABEL = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAIN: PlatformHost = { kind: 'MAIN' };
const UNKNOWN: PlatformHost = { kind: 'UNKNOWN' };

/**
 * Which teacher's or center's platform a host name opens (M2.5b, D84, D86). Answers are cached in Redis per
 * address; every change to a platform or its addresses calls `forget`. Redis being down only
 * means no cache.
 */
@Injectable()
export class PlatformHostsService {
  private readonly domain: string;
  private readonly mainUrl: string;
  private readonly protocol: string;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: OwnPlatformRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly redis: RedisService,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    @Inject(ENV) env: Env,
  ) {
    const url = new URL(env.APP_URL);
    this.domain = platformDomain(env);
    this.mainUrl = url.origin;
    this.protocol = url.protocol;
  }

  /** The platform address in a host name, or null when the host is not `<address>.<domain>`. */
  addressOf(host: string): string | null {
    const name = host.trim().toLowerCase().replace(/\.$/, '');
    const suffix = `.${this.domain}`;
    if (!name.endsWith(suffix)) return null;
    const label = name.slice(0, -suffix.length);
    return label.length <= 63 && LABEL.test(label) ? label : '';
  }

  async resolve(host: string): Promise<PlatformHost> {
    const address = this.addressOf(host);
    if (address === null) return MAIN;
    // `www.<domain>` and the other names the platform keeps are Lernova itself.
    if (RESERVED_PLATFORM_ADDRESSES.has(address)) return MAIN;
    if (!address) return UNKNOWN;
    const key = `plat:host:${address}`;
    const hit = await this.redis.client.get(key).catch(() => null);
    if (hit) return JSON.parse(hit) as PlatformHost;
    const answer = await this.lookup(address);
    await this.redis.client
      .set(key, JSON.stringify(answer), 'EX', PLATFORM_HOST_SECONDS)
      .catch(() => undefined);
    return answer;
  }

  /** Drops the cached answers for these addresses, after any change to them. */
  async forget(...addresses: (string | null | undefined)[]): Promise<void> {
    const keys = addresses.filter((a): a is string => !!a).map((a) => `plat:host:${a}`);
    if (keys.length) await this.redis.client.del(...keys).catch(() => undefined);
  }

  private lookup(address: string): Promise<PlatformHost> {
    return this.database.transaction(async (tx) => {
      const held = await this.repo.holder(tx, address);
      const now = Date.now();
      if (!held || held.kind === 'REQUESTED') return UNKNOWN;
      if (held.kind === 'OLD' && (!held.until || held.until.getTime() <= now)) return UNKNOWN;
      await setWorkspaceScope(tx, held.workspaceId);
      const workspace = await this.repo.activeWorkspace(tx, held.workspaceId);
      if (!workspace) return UNKNOWN;
      const row = await this.repo.platform(tx, workspace.id);
      if (!row?.liveAddress || !row.liveName) return UNKNOWN;
      // Stopped, or no longer in the plan: the address says so and sends students to Lernova.
      const ended: PlatformHost = { kind: 'ENDED', name: row.liveName, mainUrl: this.mainUrl };
      if (row.suspendedAt) return ended;
      const plan = await this.subscriptions.planInForce(tx, workspace.id);
      if (!subscriptionAllowsWrites(plan.state) || !plan.limits.ownPlatform) return ended;
      const origin = `${this.protocol}//${row.liveAddress}.${this.domain}`;
      if (held.kind === 'OLD') return { kind: 'MOVED', to: origin, keepPath: true };
      return {
        kind: 'PLATFORM',
        platform: {
          workspaceId: workspace.id,
          workspaceType: workspace.type,
          slug: workspace.slug,
          name: row.liveName,
          address: row.liveAddress,
          host: `${row.liveAddress}.${this.domain}`,
          origin,
          color: row.color as PlatformColor,
          logoUrl: row.logoRef ? this.photos.url(row.logoRef) : null,
          mainUrl: this.mainUrl,
        },
      };
    }, {});
  }
}
