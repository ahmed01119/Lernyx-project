import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

const RAN = 'jobs-ran';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CATCH_UP = 2 * 60 * MINUTE;

export type Repeat = { every: number } | { pattern: string; tz: string };

/** How long after its last good run a job is late: a few runs missed, not one. */
export function lateAfter(repeat: Repeat): number {
  if ('every' in repeat) return Math.max(3 * repeat.every, 30 * MINUTE);
  // Every day, or on some days of the week.
  return repeat.pattern.endsWith('* * *') ? DAY + CATCH_UP : 7 * DAY;
}

/** When each of the worker's jobs last finished without an error (M12.5). */
@Injectable()
export class JobLog {
  private readonly started = Date.now();

  constructor(private readonly redis: RedisService) {}

  async run<T>(name: string, job: () => Promise<T>): Promise<T> {
    const result = await job();
    await this.redis.client.hset(RAN, name, String(Date.now()));
    return result;
  }

  /** The jobs that should have finished by now and did not. */
  async late(jobs: Map<string, number>, now: Date): Promise<string[]> {
    const ran = await this.redis.client.hgetall(RAN);
    // After the worker itself was down, its jobs get time to catch up.
    const up = now.getTime() - this.started;
    const late: string[] = [];
    for (const [name, limit] of jobs) {
      // A job that is new here counts from now.
      if (!ran[name]) await this.redis.client.hsetnx(RAN, name, String(now.getTime()));
      else if (now.getTime() - Number(ran[name]) > limit && up > Math.min(limit, CATCH_UP)) {
        late.push(name);
      }
    }
    return late;
  }
}
