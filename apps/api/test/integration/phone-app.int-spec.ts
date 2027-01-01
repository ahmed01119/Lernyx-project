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

/** What the API does for the phone app and not for the website (M11.1, D124). */
describe('phone app', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  const sent: OtpMessage[] = [];
  const phone = { 'x-app-platform': 'ANDROID', 'x-app-version': '1.4.0' };

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      APP_MIN_VERSION_ANDROID: '1.3.0',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => Promise.resolve(void sent.push(m)) })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    await app.get(RedisService).client.flushall();
  });

  afterAll(async () => {
    delete process.env.APP_MIN_VERSION_ANDROID;
    await app.close();
    await owner.pool.end();
  });

  it('answers the pages inside the app, and no other site', async () => {
    for (const origin of ['https://localhost', 'capacitor://localhost']) {
      const asked = await http
        .options('/api/v1/me')
        .set({
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization,x-app-platform,x-app-version',
        })
        .expect(204);
      expect(asked.headers['access-control-allow-origin']).toBe(origin);
      expect(asked.headers['access-control-allow-headers']).toContain('x-app-version');
      // Tokens only: a browser's session cookie never goes along.
      expect(asked.headers['access-control-allow-credentials']).toBeUndefined();
    }
    const other = await http.get('/api/v1/health').set('Origin', 'https://example.com');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses an app that is too old, readably from its pages, and never the website', async () => {
    const old = { 'x-app-platform': 'ANDROID', 'x-app-version': '1.2.9' };
    const refused = await http
      .get('/api/v1/health')
      .set({ ...old, Origin: 'https://localhost' })
      .expect(426);
    expect(refused.body.code).toBe('APP_UPDATE_REQUIRED');
    expect(refused.headers['access-control-allow-origin']).toBe('https://localhost');
    await http.get('/api/v1/health').set('x-app-platform', 'ANDROID').expect(426);
    await http.get('/api/v1/health').set(phone).expect(200);
    await http
      .get('/api/v1/health')
      .set({ ...old, 'x-app-platform': 'IOS' })
      .expect(200);
    await http.get('/api/v1/health').expect(200);
  });

  it('keeps the session in the body, and leaves out what is about paying', async () => {
    const identifier = 'student.phone-app@example.com';
    const device = {
      id: `phone-app-${'z'.repeat(20)}`,
      platform: 'IOS',
      label: 'Lernova · iPhone',
    };
    const registered = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Student on a phone',
        identifier,
        password: 'kitab-el-fizya-2026',
        locale: 'ar',
        acceptTerms: true,
        accountType: 'STUDENT',
        device,
      })
      .expect(201);
    const session = await http
      .post('/api/v1/auth/otp/verify')
      .send({
        verificationId: registered.body.data.challenge.verificationId,
        code: sent.findLast((m) => m.destination === identifier)!.code,
        device,
      })
      .expect(200);
    expect(session.headers['set-cookie']).toBeUndefined();
    expect(session.body.data.refreshToken).toBeTypeOf('string');

    const web = { Authorization: `Bearer ${session.body.data.accessToken}` };
    const inApp = { ...web, ...phone };
    for (const kind of ['RECEIPT_APPROVED', 'INSTALLMENT_DUE', 'HELP_REPLIED', 'GIFT_READY']) {
      await owner.pool.query(
        `insert into notifications (user_id, kind, params) values ($1, $2, '{}')`,
        [session.body.data.user.id, kind],
      );
    }
    const kinds = (body: { data: { kind: string }[] }) => body.data.map((n) => n.kind).sort();
    const onPhone = await http.get('/api/v1/me/notifications').set(inApp).expect(200);
    expect(kinds(onPhone.body)).toEqual(['HELP_REPLIED', 'RECEIPT_APPROVED']);
    expect(onPhone.body.unread).toBe(2);
    const onWeb = await http.get('/api/v1/me/notifications').set(web).expect(200);
    expect(onWeb.body.data).toHaveLength(4);

    // Reading all on the phone does not hide on the website what the phone never showed.
    const read = await http.post('/api/v1/me/notifications/read').set(inApp).send({}).expect(200);
    expect(read.body.data.unread).toBe(0);
    const left = await http.get('/api/v1/me/notifications/unread').set(web).expect(200);
    expect(left.body.data.unread).toBe(2);
  });
});
