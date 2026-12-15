import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../common/errors/app-error.js';
import type { ErrorCode } from '@edu/shared';
import { RedisService } from './redis.service.js';

export interface RateLimit {
  /** Short stable name, part of the Redis key, e.g. `otp-send-destination`. */
  name: string;
  limit: number;
  windowSeconds: number;
  /** Error code when exceeded (default RATE_LIMITED). */
  code?: ErrorCode;
}

// Fixed window counter: one atomic INCR, the key expires with the window.
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;

/** Rate limits shared by every API instance (section 7.1, 14.1). */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: RedisService) {}

  /** Counts one hit for `subject`; throws 429 with Retry-After once the limit is passed. */
  async hit(rule: RateLimit, subject: string): Promise<void> {
    const key = `rl:${rule.name}:${subject}`;
    const [count, ttl] = (await this.redis.client.eval(HIT_SCRIPT, 1, key, rule.windowSeconds)) as [
      number,
      number,
    ];
    if (count > rule.limit) {
      throw new AppError(rule.code ?? 'RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS, {
        retryAfter: Math.max(ttl, 1),
      });
    }
  }

  /** Checks several limits; all are counted, the first exceeded one is reported. */
  async hitAll(checks: [RateLimit, string][]): Promise<void> {
    const results = await Promise.allSettled(
      checks.map(([rule, subject]) => this.hit(rule, subject)),
    );
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** Clears a counter, e.g. failed logins after a successful one. */
  async reset(rule: RateLimit, subject: string): Promise<void> {
    await this.redis.client.del(`rl:${rule.name}:${subject}`);
  }
}
