import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../redis/redis.service.js';

/** After this long the next visitor starts a rebuild: new courses and ratings show within it. */
export const DIRECTORY_FRESH_SECONDS = 300;
/** Until then a visitor is shown the older one while it is rebuilt. */
const KEPT_SECONDS = 600;
/** One rebuild at a time across the API's processes; longer than a rebuild takes. */
const REBUILD_SECONDS = 60;

const GENERATION = 'pub:dir:gen';

interface Kept<T> {
  builtAt: number;
  value: T;
}

/**
 * Everything the student directory (D102) and the explore page (M9.3) list, in one Redis key. A
 * change of listing or photo moves to the next generation, so what was built before it, or is
 * being built, is never shown again. Redis being down only means no cache.
 */
@Injectable()
export class DirectoryCache {
  constructor(private readonly redis: RedisService) {}

  /** The current generation: read before building, and kept with what was built. */
  async generation(): Promise<string> {
    return (await this.redis.client.get(GENERATION).catch(() => null)) ?? '0';
  }

  async get<T>(generation: string): Promise<{ value: T; stale: boolean } | null> {
    try {
      const hit = await this.redis.client.get(key(generation));
      if (!hit) return null;
      const { builtAt, value } = JSON.parse(hit) as Kept<T>;
      return { value, stale: Date.now() - builtAt > DIRECTORY_FRESH_SECONDS * 1000 };
    } catch {
      return null;
    }
  }

  async set(generation: string, value: unknown): Promise<void> {
    const kept: Kept<unknown> = { builtAt: Date.now(), value };
    await this.redis.client
      .set(key(generation), JSON.stringify(kept), 'EX', KEPT_SECONDS)
      .catch(() => undefined);
  }

  /** True for the one caller who should rebuild now. */
  async claim(generation: string): Promise<boolean> {
    const won = await this.redis.client
      .set(`${key(generation)}:building`, '1', 'EX', REBUILD_SECONDS, 'NX')
      .catch(() => null);
    return won === 'OK';
  }

  async forget(): Promise<void> {
    await this.redis.client.incr(GENERATION).catch(() => undefined);
  }
}

const key = (generation: string) => `pub:dir:${generation}`;
