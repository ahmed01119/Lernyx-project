import { HttpException } from '@nestjs/common';
import type { DatabaseService } from '../../../database/database.service.js';
import type { RedisService } from '../../../redis/redis.service.js';
import { ReadinessController } from './readiness.controller.js';

function controller(db: () => Promise<unknown>, ping: () => Promise<unknown>) {
  return new ReadinessController(
    { db: { execute: db } } as unknown as DatabaseService,
    { client: { ping } } as unknown as RedisService,
  );
}

describe('ReadinessController', () => {
  it('is ready when the database and Redis answer', async () => {
    const ready = controller(vi.fn().mockResolvedValue([]), vi.fn().mockResolvedValue('PONG'));
    await expect(ready.ready()).resolves.toEqual({ data: { status: 'ok' } });
  });

  it('answers 503 when a dependency is down', async () => {
    const ready = controller(
      vi.fn().mockResolvedValue([]),
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    );
    await expect(ready.ready()).rejects.toMatchObject({ status: 503 } as Partial<HttpException>);
  });
});
