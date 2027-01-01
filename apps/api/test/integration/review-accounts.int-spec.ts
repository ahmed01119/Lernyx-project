import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';

const PASSWORD = 'kitab-el-fizya-2026';
const CODE = '482913';
const REVIEWER = 'store-review@example.com';
const STAFF = 'store-review-staff@example.com';
const OTHER = 'store-review-not@example.com';

/** The stores' reviewers pass a new device with a code set on the server (M11.6, D125). */
describe("the reviewers' accounts", () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  const sent: OtpMessage[] = [];
  const ids = new Map<string, string>();

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      REVIEW_ACCOUNTS: `${REVIEWER},${STAFF}`,
      REVIEW_CODE: CODE,
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => Promise.resolve(void sent.push(m)) })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    for (const [email, accountType] of [
      [REVIEWER, 'STUDENT'],
      [STAFF, 'STUDENT'],
      [OTHER, 'STUDENT'],
    ]) {
      await app.get(RedisService).client.flushall();
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Store review',
          identifier: email,
          password: PASSWORD,
          locale: 'en',
          acceptTerms: true,
          accountType,
          device: device('first'),
        })
        .expect(201);
      // Signing up takes the code that was sent, whoever it is.
      const { challenge } = res.body.data;
      await verify(challenge, CODE, 'first').expect(422);
      const code = sent.findLast((m) => m.destination === email)!.code;
      const session = await verify(challenge, code, 'first').expect(200);
      ids.set(email, session.body.data.user.id);
    }
    await owner.pool.query(`insert into platform_admins (user_id, totp_secret) values ($1, 'x')`, [
      ids.get(STAFF),
    ]);
  });

  afterAll(async () => {
    delete process.env['REVIEW_ACCOUNTS'];
    delete process.env['REVIEW_CODE'];
    await owner.pool.query('delete from platform_admins where user_id = $1', [ids.get(STAFF)]);
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
    sent.length = 0;
  });

  const device = (id: string) => ({
    id: `review-${id}`.padEnd(32, 'q'),
    platform: 'ANDROID',
    label: 'Review test',
  });
  const verify = (challenge: { verificationId: string }, code: string, on: string) =>
    http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: challenge.verificationId, code, device: device(on) });
  const login = (identifier: string, on: string, password = PASSWORD) =>
    http.post('/api/v1/auth/login').send({ identifier, password, device: device(on) });

  it('takes the set code on a new device, sends nothing, and is in the activity log', async () => {
    await login(REVIEWER, 'second', 'not-the-password').expect(401);
    const res = await login(REVIEWER, 'second').expect(200);
    expect(res.body.data).toMatchObject({ status: 'OTP_REQUIRED', reason: 'NEW_DEVICE' });
    await verify(res.body.data.challenge, '000000', 'second').expect(422);
    await verify(res.body.data.challenge, CODE, 'second').expect(200);
    expect(sent).toHaveLength(0);
    const log = await owner.pool.query(
      `select 1 from audit_logs where action = 'auth.review_code.use' and entity_id = $1`,
      [ids.get(REVIEWER)],
    );
    expect(log.rowCount).toBe(1);
  });

  it('keeps the same code when asked to send it again', async () => {
    const res = await login(REVIEWER, 'third').expect(200);
    await app.get(RedisService).client.flushall();
    const again = await http
      .post('/api/v1/auth/otp/resend')
      .send({ verificationId: res.body.data.challenge.verificationId })
      .expect(200);
    await verify(again.body.data, CODE, 'third').expect(200);
    expect(sent).toHaveLength(0);
  });

  it('never opens an account with another role, nor one that is not named', async () => {
    for (const email of [STAFF, OTHER]) {
      const res = await login(email, 'second').expect(200);
      await verify(res.body.data.challenge, CODE, 'second').expect(422);
      expect(sent.at(-1)?.destination).toBe(email);
    }
  });

  it('does not reset a password', async () => {
    const res = await http
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: REVIEWER })
      .expect(200);
    await http
      .post('/api/v1/auth/password/reset')
      .send({
        verificationId: res.body.data.verificationId,
        code: CODE,
        newPassword: 'another-long-password-2026',
      })
      .expect(422);
    expect(sent).toHaveLength(1);
  });
});
