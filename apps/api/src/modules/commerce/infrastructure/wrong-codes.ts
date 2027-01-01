import { Injectable } from '@nestjs/common';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { RedisService } from '../../../redis/redis.service.js';

const HOUR = 3600;
/** Counted only: what stops a person is the limit on each account and device. */
const counter = (name: string): RateLimit => ({ name, limit: Infinity, windowSeconds: HOUR });
const ALL = counter('wrong-codes');
const ONE_ADDRESS = counter('wrong-codes-ip');
/** Far over what mistyped cards make. Many students share one address on mobile internet. */
export const BURST = { all: 200, oneAddress: 40 };
const KEY = 'wrong-codes-burst';

/** Many wrong access codes at once: somebody guessing with many accounts (14.4, M12.5). */
@Injectable()
export class WrongCodes {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly redis: RedisService,
  ) {}

  async note(ip: string | undefined): Promise<void> {
    const all = await this.limiter.hit(ALL, 'all');
    const one = ip ? await this.limiter.hit(ONE_ADDRESS, ip) : 0;
    if (one >= BURST.oneAddress) await this.redis.client.set(KEY, `one:${one}`, 'EX', HOUR);
    else if (all >= BURST.all) await this.redis.client.set(KEY, `all:${all}`, 'EX', HOUR);
  }

  async burst(): Promise<{ oneAddress: boolean; count: number } | null> {
    const [kind, count] = ((await this.redis.client.get(KEY)) ?? '').split(':');
    return count ? { oneAddress: kind === 'one', count: Number(count) } : null;
  }
}
