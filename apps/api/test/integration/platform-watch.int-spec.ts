import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { BURST, WrongCodes } from '../../src/modules/commerce/infrastructure/wrong-codes.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { PlatformWatch } from '../../src/worker/platform-watch.js';
import { WorkerModule } from '../../src/worker/worker.module.js';
import { connect, type TestDatabase } from './database-helpers.js';

/** The watch over the platform (M12.5, D126), from the worker to the email. */
describe('watching over the platform', () => {
  let app: INestApplication<App>;
  let worker: INestApplication;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  const sent: MailMessage[] = [];

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      ALERT_EMAIL: 'ops@example.com',
      CLAMAV_HOST: '127.0.0.1',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    // Not started: the watch is called as the clock would.
    worker = (
      await Test.createTestingModule({ imports: [WorkerModule] })
        .overrideProvider(MAIL_SENDER)
        .useValue({ send: (m: MailMessage) => Promise.resolve(void sent.push(m)) })
        .compile()
    ).createNestApplication();
    owner = connect(inject('ownerDatabaseUrl'));
  });

  afterAll(async () => {
    delete process.env['ALERT_EMAIL'];
    delete process.env['CLAMAV_HOST'];
    await app.close();
    await worker.close();
    await owner.pool.end();
  });

  it('says whether the worker is alive, and tells once what is wrong', async () => {
    const redis = worker.get(RedisService, { strict: false }).client;
    await app.get(RedisService).client.flushall();
    await redis.flushall();
    await http.get('/api/v1/health/worker').expect(503);

    const { rows } = await owner.pool.query<{ id: string; slug: string }>(
      `with person as (
         insert into users (full_name, email, password_hash)
         values ('Watched student', $1, 'x') returning id)
       insert into workspaces (type, name, slug, status, owner_user_id)
       select 'TEACHER', 'Watched', $2, 'ACTIVE', id from person returning id, slug`,
      [`watch.${randomUUID()}@example.com`, `watch-${randomUUID().slice(0, 8)}`],
    );
    await owner.pool.query(
      `insert into file_scans (ref, workspace_id, created_at)
       values ($1, $2, now() - interval '1 hour')`,
      [`${rows[0].id}/waits`, rows[0].id],
    );
    // 2 in the morning in Cairo, last night.
    await owner.pool.query(
      `insert into audit_logs (id, occurred_at, actor_type, action, entity_type)
       select uuidv7(), night, 'PLATFORM_ADMIN', 'admin.mfa.verify', 'user' from (
         select case when local > now() - interval '1 minute' then local - interval '1 day' else local end as night
         from (select (date_trunc('day', now() at time zone 'Africa/Cairo') + interval '2 hours')
           at time zone 'Africa/Cairo' as local) t) n`,
    );
    const codes = worker.get(WrongCodes, { strict: false });
    for (let i = 0; i < BURST.oneAddress; i++) await codes.note('203.0.113.9');

    const watch = worker.get(PlatformWatch, { strict: false });
    expect(await watch.run(new Map())).toBe(1);
    const text = sent[0]?.text ?? '';
    expect(text).toContain('docker compose logs clamav');
    expect(text).toContain(`${BURST.oneAddress}`);
    expect(text).toContain('ليلًا');
    expect(text).not.toContain('Watched');
    expect(text).not.toContain('203.0.113.9');
    expect(await watch.run(new Map())).toBe(0);

    await app.get(RedisService).client.set('worker-alive', '1', 'EX', 60);
    await http.get('/api/v1/health/worker').expect(200);
    await owner.pool.query(`delete from file_scans where ref = $1`, [`${rows[0].id}/waits`]);
  });
});
