import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { type Observable, tap } from 'rxjs';
import { RedisService } from '../../../redis/redis.service.js';
import { actingMember } from '../../workspaces/application/acting-member.js';

/** Longest a public answer is kept, even when nothing is scheduled. */
export const PUBLIC_CACHE_SECONDS = 300;

/**
 * Public page answers in Redis (section 11: public page data, invalidated on edit). Keys carry a
 * per-workspace generation; `forget` moves to the next one, so every cached page of that teacher
 * goes stale at once. Redis being down only means no cache.
 */
@Injectable()
export class PublicPageCache {
  constructor(private readonly redis: RedisService) {}

  async get<T>(workspaceId: string, part: string): Promise<T | null> {
    try {
      const key = await this.key(workspaceId, part);
      const hit = await this.redis.client.get(key);
      return hit ? (JSON.parse(hit) as T) : null;
    } catch {
      return null;
    }
  }

  async set(workspaceId: string, part: string, value: unknown, seconds: number): Promise<void> {
    try {
      const key = await this.key(workspaceId, part);
      await this.redis.client.set(
        key,
        JSON.stringify(value),
        'EX',
        Math.max(1, Math.floor(seconds)),
      );
    } catch {
      // No cache this time.
    }
  }

  async forget(workspaceId: string): Promise<void> {
    await this.redis.client.incr(`pub:gen:${workspaceId}`).catch(() => undefined);
  }

  private async key(workspaceId: string, part: string): Promise<string> {
    const generation = (await this.redis.client.get(`pub:gen:${workspaceId}`)) ?? '0';
    return `pub:${workspaceId}:${generation}:${part}`;
  }
}

/**
 * Put on a workspace controller whose changes show on the public page: after any successful
 * change (not a GET), the teacher's cached public answers are dropped.
 */
@Injectable()
export class ForgetPublicPage implements NestInterceptor {
  constructor(private readonly cache: PublicPageCache) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const method = context.switchToHttp().getRequest<{ method: string }>().method;
    if (method === 'GET') return next.handle();
    // Read now: the request's context is gone by the time the response is sent.
    const workspaceId = actingMember().workspaceId;
    return next.handle().pipe(tap({ complete: () => void this.cache.forget(workspaceId) }));
  }
}
