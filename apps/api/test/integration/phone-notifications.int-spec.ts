import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { DatabaseService } from '../../src/database/database.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { Notifier, type Notice } from '../../src/modules/notifications/application/notifier.js';
import { PushMessenger } from '../../src/modules/notifications/application/push-messenger.js';
import {
  PUSH_SENDER,
  type PushMessage,
  type PushResult,
} from '../../src/modules/notifications/application/push-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { WorkerModule } from '../../src/worker/worker.module.js';
import { connect, type TestDatabase } from './database-helpers.js';

const PASSWORD = 'kitab-el-fizya-2026';
const PHONE = { 'x-app-platform': 'ANDROID', 'x-app-version': '1.0.0' };

/** Notifications on the phone (M11.3, D124 rule 10), with a stand-in for Firebase. */
describe('notifications on the phone', () => {
  let app: INestApplication<App>;
  let worker: INestApplication;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  let workspaceId: string;
  const codes: OtpMessage[] = [];
  const sent: PushMessage[] = [];
  let answer: (m: PushMessage) => PushResult = () => 'SENT';
  let n = 0;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      PUSH_MODE: 'console',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => Promise.resolve(void codes.push(m)) })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    worker = (
      await Test.createTestingModule({ imports: [WorkerModule] })
        .overrideProvider(PUSH_SENDER)
        .useValue({
          ready: true,
          send: (m: PushMessage) => {
            sent.push(m);
            return Promise.resolve(answer(m));
          },
        })
        .compile()
    ).createNestApplication();
    owner = connect(inject('ownerDatabaseUrl'));
    await app.get(RedisService).client.flushall();
    const teacher = await signUp('TEACHER');
    const [w] = await q(
      `insert into workspaces (type, name, slug, owner_user_id, status)
       values ('TEACHER', 'Mr. Hany', 'phone-hany', $1, 'ACTIVE') returning id`,
      [teacher.id],
    );
    workspaceId = String(w.id);
  });

  beforeEach(async () => {
    sent.length = 0;
    answer = () => 'SENT';
    await q('update notifications set push_at = null');
    await app.get(RedisService).client.flushall();
  });

  afterAll(async () => {
    delete process.env.PUSH_MODE;
    await app.close();
    await worker.close();
    await owner.pool.end();
  });

  const q = async (sql: string, args: unknown[] = []) =>
    (await owner.pool.query<Record<string, unknown>>(sql, args)).rows;

  async function signUp(accountType: 'STUDENT' | 'PARENT' | 'TEACHER') {
    const i = ++n;
    const email = `phone${i}@example.com`;
    const device = { id: `phone-${i}`.padEnd(32, 'q'), platform: 'ANDROID', label: 'A phone' };
    const res = await http
      .post('/api/v1/auth/register')
      .set(PHONE)
      .send({
        fullName: `Person number ${i}`,
        identifier: email,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device,
      })
      .expect(201);
    const { verificationId } = res.body.data.challenge as { verificationId: string };
    const session = await http
      .post('/api/v1/auth/otp/verify')
      .set(PHONE)
      .send({ verificationId, code: codes.findLast((m) => m.destination === email)!.code, device })
      .expect(200);
    const { user, accessToken, refreshToken } = session.body.data as {
      user: { id: string };
      accessToken: string;
      refreshToken: string;
    };
    return {
      id: user.id,
      refreshToken,
      headers: { ...PHONE, Authorization: `Bearer ${accessToken}` },
    };
  }
  type Person = Awaited<ReturnType<typeof signUp>>;
  const register = (p: Person, installationId: string, locale = 'ar') =>
    http.put('/api/v1/me/push').set(p.headers).send({ installationId, locale });
  const tell = (people: Person[], notice: Notice, workspace: string | null = workspaceId) =>
    app.get(DatabaseService).transaction(
      (tx) =>
        app.get(Notifier).notify(
          tx,
          people.map((p) => p.id),
          workspace,
          notice,
        ),
      { platformAdmin: true },
    );
  const run = (at = Date.now()) => worker.get(PushMessenger, { strict: false }).run(new Date(at));

  it('sends what happened and from whom, once, in the language of the phone', async () => {
    const [ar, en, none] = [
      await signUp('STUDENT'),
      await signUp('STUDENT'),
      await signUp('STUDENT'),
    ];
    expect((await http.get('/api/v1/me/push').set(ar.headers).expect(200)).body.data).toEqual({
      available: true,
    });
    await register(ar, 'installation-ar').expect(204);
    await register(en, 'installation-en', 'en').expect(204);
    await tell([ar, en, none], {
      kind: 'ATTEMPT_GRADED',
      params: { title: 'Secret exam name' },
      link: '/t/{slug}/c/1/r/2',
    });
    expect(await run()).toBe(2);
    expect(await run()).toBe(0);
    expect(sent.map((m) => [m.installationId, m.title, m.body]).sort()).toEqual([
      ['installation-ar', 'اكتمل تصحيح امتحانك', 'Mr. Hany'],
      ['installation-en', 'Your exam is fully marked', 'Mr. Hany'],
    ]);
    expect(JSON.stringify(sent)).not.toContain('Secret');

    // Opening it: where it goes comes from the API, and only for whose it is.
    const id = sent.find((m) => m.installationId === 'installation-ar')!.notificationId;
    await http.post(`/api/v1/me/notifications/${id}/open`).set(en.headers).expect(404);
    const opened = await http
      .post(`/api/v1/me/notifications/${id}/open`)
      .set(ar.headers)
      .expect(200);
    expect(opened.body.data).toEqual({ link: '/t/phone-hany/c/1/r/2' });
    const unread = await http.get('/api/v1/me/notifications/unread').set(ar.headers);
    expect(unread.body.data.unread).toBe(0);
  });

  it('leaves out paying and the team, what was read, and old news', async () => {
    const p = await signUp('STUDENT');
    await register(p, 'installation-quiet').expect(204);
    await tell([p], { kind: 'INSTALLMENT_DUE' });
    await tell([p], { kind: 'RECEIPTS_WAITING', groupKey: 'receipts' });
    await tell([p], { kind: 'COMPLAINT_PLATFORM_REPLIED', link: '/w/{slug}/complaints/1' });
    await tell([p], { kind: 'HELP_REPLIED' });
    await http.post('/api/v1/me/notifications/read').set(p.headers).send({}).expect(200);
    expect(await run()).toBe(0);
    await tell([p], { kind: 'HELP_REPLIED' });
    expect(await run(Date.now() + 2 * 3_600_000)).toBe(0);
    expect(await run()).toBe(0);
    expect(sent).toEqual([]);
  });

  it('rings again for one that folds into an unread one', async () => {
    const p = await signUp('STUDENT');
    await register(p, 'installation-fold').expect(204);
    const release = { kind: 'CONTENT_RELEASED', groupKey: 'course:1' } as const;
    await tell([p], release);
    expect(await run()).toBe(1);
    await tell([p], release);
    expect(await run()).toBe(1);
    expect(sent[0].notificationId).toBe(sent[1].notificationId);
  });

  it('stops when the person signs out, turns it off, or removes the app', async () => {
    const [out, off, gone] = [
      await signUp('STUDENT'),
      await signUp('PARENT'),
      await signUp('STUDENT'),
    ];
    await register(out, 'installation-out').expect(204);
    await register(off, 'installation-off').expect(204);
    await register(gone, 'installation-gone').expect(204);
    await http
      .post('/api/v1/auth/logout')
      .set(out.headers)
      .send({ refreshToken: out.refreshToken })
      .expect(204);
    await http.delete('/api/v1/me/push').set(off.headers).expect(204);
    answer = () => 'GONE';
    await tell([out, off, gone], { kind: 'HELP_REPLIED' });
    expect(await run()).toBe(0);
    expect(sent.map((m) => m.installationId)).toEqual(['installation-gone']);
    expect(
      await q('select 1 from push_devices where user_id = any ($1)', [[out.id, off.id, gone.id]]),
    ).toEqual([]);
  });

  it('gives a phone to whoever signed in on it last', async () => {
    const [first, second] = [await signUp('STUDENT'), await signUp('STUDENT')];
    await register(first, 'installation-shared').expect(204);
    await register(second, 'installation-shared').expect(204);
    await register(second, 'installation-renewed').expect(204);
    await tell([first, second], { kind: 'HELP_REPLIED' });
    expect(await run()).toBe(1);
    expect(sent.map((m) => m.installationId)).toEqual(['installation-renewed']);
  });

  it('tries three times while Firebase is busy', async () => {
    const p = await signUp('STUDENT');
    await register(p, 'installation-busy').expect(204);
    await tell([p], { kind: 'LIVE_STARTED' });
    answer = () => 'RETRY';
    for (let i = 0; i < 4; i++) {
      expect(await run()).toBe(0);
      // Not before its time.
      expect(await run()).toBe(0);
      await q('update notifications set push_at = now() where push_at is not null');
    }
    expect(sent).toHaveLength(3);
    expect(sent[0].ttlSeconds).toBe(1800);
  });

  it('is for the app only', async () => {
    const p = await signUp('STUDENT');
    await http
      .put('/api/v1/me/push')
      .set('Authorization', p.headers.Authorization)
      .send({ installationId: 'installation-web', locale: 'ar' })
      .expect(403);
    await register(p, 'bad id!').expect(400);
  });
});
