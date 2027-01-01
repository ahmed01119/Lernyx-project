import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Public } from '../../../common/auth/public.decorator.js';
import { DatabaseService } from '../../../database/database.service.js';
import { RedisService } from '../../../redis/redis.service.js';
import { WORKER_ALIVE } from '../worker-alive.js';

const TIMEOUT_MS = 2000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS).unref(),
    ),
  ]);
}

/**
 * Readiness: the instance can serve requests (database and Redis answer). Used by the deploy to
 * wait for a new version and by uptime checks; liveness stays at GET /health.
 * Two checks only, in the API's own response envelope, so no health-check library is needed.
 */
@Public()
@Controller('health')
export class ReadinessController {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  @Get('ready')
  async ready(): Promise<{ data: { status: 'ok' } }> {
    const [db, cache] = await Promise.allSettled([
      withTimeout(this.database.db.execute(sql`select 1`)),
      withTimeout(this.redis.client.ping()),
    ]);
    if (db.status === 'rejected' || cache.status === 'rejected') {
      throw new HttpException('Service unavailable', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { data: { status: 'ok' } };
  }

  /** The worker answers nobody itself (no HTTP): it leaves a sign in Redis every minute (M12.5). */
  @Get('worker')
  async worker(): Promise<{ data: { status: 'ok' } }> {
    const alive = await withTimeout(this.redis.client.get(WORKER_ALIVE)).catch(() => null);
    if (!alive) throw new HttpException('Worker is down', HttpStatus.SERVICE_UNAVAILABLE);
    return { data: { status: 'ok' } };
  }
}
