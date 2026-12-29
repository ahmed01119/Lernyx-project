import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../redis/redis.service.js';

/** How long the built directory is kept: new courses and ratings show within this time. */
export const DIRECTORY_CACHE_SECONDS = 300;

const KEY = 'pub:dir';

/**
 * The whole students' directory (D102) in one Redis key, rebuilt at most every few minutes. A
 * change of listing or photo drops it at once. Redis being down only means no cache.
 */
@Injectable()
export class DirectoryCache {
  constructor(private readonly redis: RedisService) {}

  async get<T>(): Promise<T | null> {
    try {
      const hit = await this.redis.client.get(KEY);
      return hit ? (JSON.parse(hit) as T) : null;
    } catch {
      return null;
    }
  }

  async set(value: unknown): Promise<void> {
    await this.redis.client
      .set(KEY, JSON.stringify(value), 'EX', DIRECTORY_CACHE_SECONDS)
      .catch(() => undefined);
  }

  async forget(): Promise<void> {
    await this.redis.client.del(KEY).catch(() => undefined);
  }
}
