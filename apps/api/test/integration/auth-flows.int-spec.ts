import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';

// End-to-end authentication flows over HTTP, against real PostgreSQL and Redis (section 10.1, 10.2, D63).

class CapturingOtpSender {
  readonly sent: OtpMessage[] = [];
  send(message: OtpMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
  lastCodeFor(destination: string): string {
    const message = this.sent.findLast((m) => m.destination === destination);
    if (!message) throw new Error(`No OTP sent to ${destination}`);
    return message.code;
  }
}

let phoneCounter = 0;
/** A fresh Egyptian mobile for each test, e.g. 01000000001. */
const newPhone = () => `010${String(++phoneCounter).padStart(8, '0')}`;
const e164 = (local: string) => `+20${local.slice(1)}`;
const device = (n: number, platform: 'WEB' | 'ANDROID' = 'ANDROID') => ({
  id: `test-device-${n}-${'x'.repeat(16)}`,
  platform,
  label: `Test device ${n}`,
});
const PASSWORD = 'kitab-el-fizya-2026';

describe('authentication flows', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: CapturingOtpSender;
  let owner: TestDatabase;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
    });
    otp = new CapturingOtpSender();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
  });

  afterAll(async () => {
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    // Rate-limit counters are per phone and per IP; every test starts with a clean slate.
    await app.get(RedisService).client.flushall();
  });

  /** Registers and verifies a student; returns the phone and the mobile session. */
  async function signUp(phone = newPhone(), dev = device(1)) {
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Sara Ahmed',
        identifier: phone,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        device: dev,
      })
      .expect(201);
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({
        verificationId: reg.body.data.challenge.verificationId,
        code: otp.lastCodeFor(e164(phone)),
        device: dev,
      })
      .expect(200);
    return { phone, session: verified.body.data };
  }

  function login(phone: string, dev: ReturnType<typeof device>, password = PASSWORD) {
    return http.post('/api/v1/auth/login').send({ identifier: phone, password, device: dev });
  }

  describe('sign-up', () => {
    it('registers, sends a WhatsApp code, verifies it and signs in', async () => {
      const phone = newPhone();
      const reg = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Sara Ahmed',
          identifier: phone,
          password: PASSWORD,
          locale: 'ar',
          acceptTerms: true,
          device: device(1),
        })
        .expect(201);
      expect(reg.body.data).toMatchObject({
        status: 'OTP_REQUIRED',
        reason: 'VERIFY_ACCOUNT',
        challenge: { channel: 'WHATSAPP', destination: '+2010******' + e164(phone).slice(-2) },
      });
      expect(otp.sent.at(-1)).toMatchObject({
        channel: 'WHATSAPP',
        destination: e164(phone),
        locale: 'ar',
      });

      const verified = await http
        .post('/api/v1/auth/otp/verify')
        .send({
          verificationId: reg.body.data.challenge.verificationId,
          code: otp.lastCodeFor(e164(phone)),
          device: device(1),
        })
        .expect(200);
      expect(verified.body.data).toMatchObject({
        status: 'AUTHENTICATED',
        user: { phone: e164(phone), phoneVerified: true, roles: ['STUDENT'] },
      });
      expect(verified.body.data.refreshToken).toBeTypeOf('string');

      const me = await http
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${verified.body.data.accessToken}`)
        .expect(200);
      expect(me.body.data).toMatchObject({ fullName: 'Sara Ahmed', phoneVerified: true });
    });

    it('records consent and an audit entry', async () => {
      const { session } = await signUp();
      const { rows } = await owner.db.execute<{ consents: number; audits: number }>(sql`
        select (select count(*)::int from user_consents where user_id = ${session.user.id}) as consents,
               (select count(*)::int from audit_logs where actor_user_id = ${session.user.id}) as audits`);
      expect(rows[0]).toEqual({ consents: 2, audits: 2 }); // user.register + auth.device.register
    });

    it('refuses an identifier that already has an account', async () => {
      const { phone } = await signUp();
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Someone Else',
          identifier: phone,
          password: PASSWORD,
          locale: 'en',
          acceptTerms: true,
          device: device(9),
        })
        .expect(409);
      expect(res.body.code).toBe('AUTH_IDENTIFIER_TAKEN');
    });

    it('returns field error codes as Problem Details', async () => {
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Sara',
          identifier: '0131234',
          password: 'short',
          locale: 'ar',
          acceptTerms: false,
          device: device(1),
        })
        .expect(400);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      expect(res.body.traceId).toBeTypeOf('string');
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          { field: 'identifier', code: 'INVALID_IDENTIFIER' },
          { field: 'password', code: 'PASSWORD_TOO_SHORT' },
          { field: 'acceptTerms', code: 'TERMS_NOT_ACCEPTED' },
        ]),
      );
    });

    it('rejects a well-known password', async () => {
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Sara Ahmed',
          identifier: newPhone(),
          password: 'Password123',
          locale: 'ar',
          acceptTerms: true,
          device: device(1),
        })
        .expect(400);
      expect(res.body.errors).toEqual([{ field: 'password', code: 'PASSWORD_TOO_COMMON' }]);
    });

    it('accepts email sign-up and sends the code by email', async () => {
      await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Omar Ali',
          identifier: 'Omar.Ali@Example.com',
          password: PASSWORD,
          locale: 'en',
          acceptTerms: true,
          device: device(1),
        })
        .expect(201);
      expect(otp.sent.at(-1)).toMatchObject({
        channel: 'EMAIL',
        destination: 'omar.ali@example.com',
        locale: 'en',
      });
    });
  });

  describe('one-time codes', () => {
    async function startSignUp(dev = device(1)) {
      const phone = newPhone();
      const reg = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Sara Ahmed',
          identifier: phone,
          password: PASSWORD,
          locale: 'ar',
          acceptTerms: true,
          device: dev,
        })
        .expect(201);
      return { phone, verificationId: reg.body.data.challenge.verificationId as string };
    }

    it('counts wrong codes and locks the code after 5 attempts', async () => {
      const { phone, verificationId } = await startSignUp();
      const right = otp.lastCodeFor(e164(phone));
      const wrong = right === '000000' ? '111111' : '000000';
      const first = await http
        .post('/api/v1/auth/otp/verify')
        .send({ verificationId, code: wrong, device: device(1) })
        .expect(422);
      expect(first.body).toMatchObject({ code: 'AUTH_OTP_INVALID', attemptsRemaining: 4 });
      for (let i = 0; i < 4; i++) {
        await http
          .post('/api/v1/auth/otp/verify')
          .send({ verificationId, code: wrong, device: device(1) });
      }
      const locked = await http
        .post('/api/v1/auth/otp/verify')
        .send({ verificationId, code: right, device: device(1) })
        .expect(422);
      expect(locked.body.code).toBe('AUTH_OTP_TOO_MANY_ATTEMPTS');
    });

    it('only accepts the code from the device that asked for it', async () => {
      const { phone, verificationId } = await startSignUp(device(1));
      const res = await http
        .post('/api/v1/auth/otp/verify')
        .send({ verificationId, code: otp.lastCodeFor(e164(phone)), device: device(2) })
        .expect(403);
      expect(res.body.code).toBe('AUTH_DEVICE_MISMATCH');
    });

    it('enforces the 60-second resend cooldown with Retry-After', async () => {
      const { verificationId } = await startSignUp();
      const res = await http.post('/api/v1/auth/otp/resend').send({ verificationId }).expect(429);
      expect(res.body.code).toBe('AUTH_OTP_RESEND_TOO_SOON');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('a resent code replaces the previous one', async () => {
      const { phone, verificationId } = await startSignUp();
      const oldCode = otp.lastCodeFor(e164(phone));
      await app.get(RedisService).client.flushall(); // skip the cooldown
      const resent = await http
        .post('/api/v1/auth/otp/resend')
        .send({ verificationId })
        .expect(200);
      const old = await http
        .post('/api/v1/auth/otp/verify')
        .send({ verificationId, code: oldCode, device: device(1) })
        .expect(422);
      expect(old.body.code).toBe('AUTH_OTP_EXPIRED');
      await http
        .post('/api/v1/auth/otp/verify')
        .send({
          verificationId: resent.body.data.verificationId,
          code: otp.lastCodeFor(e164(phone)),
          device: device(1),
        })
        .expect(200);
    });
  });

  describe('sign-in and devices', () => {
    it('signs in directly on a registered device', async () => {
      const { phone } = await signUp();
      const sent = otp.sent.length;
      const res = await login(phone, device(1)).expect(200);
      expect(res.body.data.status).toBe('AUTHENTICATED');
      expect(otp.sent.length).toBe(sent); // no message, no cost
    });

    it('gives the same answer for a wrong password and an unknown account', async () => {
      const { phone } = await signUp();
      const wrong = await login(phone, device(1), 'not-the-password').expect(401);
      const unknown = await login(newPhone(), device(1)).expect(401);
      expect(wrong.body.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(unknown.body.code).toBe('AUTH_INVALID_CREDENTIALS');
    });

    it('asks for a code on a new device, then lists both devices', async () => {
      const { phone } = await signUp();
      const res = await login(phone, device(2)).expect(200);
      expect(res.body.data).toMatchObject({ status: 'OTP_REQUIRED', reason: 'NEW_DEVICE' });
      const verified = await http
        .post('/api/v1/auth/otp/verify')
        .send({
          verificationId: res.body.data.challenge.verificationId,
          code: otp.lastCodeFor(e164(phone)),
          device: device(2),
        })
        .expect(200);
      const devices = await http
        .get('/api/v1/me/devices')
        .set('Authorization', `Bearer ${verified.body.data.accessToken}`)
        .expect(200);
      expect(devices.body.data).toHaveLength(2);
      expect(devices.body.data.filter((d: { current: boolean }) => d.current)).toHaveLength(1);
      expect(devices.body.data.find((d: { current: boolean }) => d.current).label).toBe(
        'Test device 2',
      );
    });

    it('blocks a 5th device with the list of registered devices, without sending a code', async () => {
      const { phone } = await signUp(newPhone(), device(1));
      for (const n of [2, 3, 4]) {
        await app.get(RedisService).client.flushall();
        const res = await login(phone, device(n)).expect(200);
        await http
          .post('/api/v1/auth/otp/verify')
          .send({
            verificationId: res.body.data.challenge.verificationId,
            code: otp.lastCodeFor(e164(phone)),
            device: device(n),
          })
          .expect(200);
      }
      const sent = otp.sent.length;
      const blocked = await login(phone, device(5)).expect(403);
      expect(blocked.body).toMatchObject({ code: 'AUTH_DEVICE_LIMIT_REACHED', limit: 4 });
      expect(blocked.body.devices).toHaveLength(4);
      expect(otp.sent.length).toBe(sent);
    });

    it('asks a never-verified account to verify when it signs in', async () => {
      const phone = newPhone();
      await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Sara Ahmed',
          identifier: phone,
          password: PASSWORD,
          locale: 'ar',
          acceptTerms: true,
          device: device(1),
        })
        .expect(201);
      await app.get(RedisService).client.flushall();
      const res = await login(phone, device(1)).expect(200);
      expect(res.body.data).toMatchObject({ status: 'OTP_REQUIRED', reason: 'VERIFY_ACCOUNT' });
    });
  });

  describe('sessions', () => {
    const refresh = (refreshToken: string) =>
      http.post('/api/v1/auth/refresh').send({ refreshToken });

    it('rotates the refresh token on every use', async () => {
      const { session } = await signUp();
      const first = await refresh(session.refreshToken).expect(200);
      expect(first.body.data.refreshToken).not.toBe(session.refreshToken);
      await refresh(first.body.data.refreshToken).expect(200);
    });

    it('treats an immediate double refresh (two tabs) as stale, not theft', async () => {
      const { session } = await signUp();
      const rotated = await refresh(session.refreshToken).expect(200);
      const stale = await refresh(session.refreshToken).expect(401);
      expect(stale.body.code).toBe('AUTH_REFRESH_STALE');
      await refresh(rotated.body.data.refreshToken).expect(200);
    });

    it('revokes the whole session when an old token comes back later (theft detection)', async () => {
      const { session } = await signUp();
      const rotated = await refresh(session.refreshToken).expect(200);
      const sessionId = session.refreshToken.split('.')[0];
      await owner.db.execute(
        sql`update user_sessions set rotated_at = now() - interval '1 minute' where id = ${sessionId}`,
      );

      const reused = await refresh(session.refreshToken).expect(401);
      expect(reused.body.code).toBe('AUTH_SESSION_REVOKED');
      const legit = await refresh(rotated.body.data.refreshToken).expect(401);
      expect(legit.body.code).toBe('AUTH_SESSION_REVOKED');
      const { rows } = await owner.db.execute<{ reason: string }>(
        sql`select revoke_reason as reason from user_sessions where id = ${sessionId}`,
      );
      expect(rows[0].reason).toBe('REUSE_DETECTED');
    });

    it('logout ends the session', async () => {
      const { session } = await signUp();
      await http
        .post('/api/v1/auth/logout')
        .send({ refreshToken: session.refreshToken })
        .expect(204);
      const res = await refresh(session.refreshToken).expect(401);
      expect(res.body.code).toBe('AUTH_SESSION_REVOKED');
    });

    it('web: refresh token in an httpOnly cookie, CSRF header required', async () => {
      const { phone } = await signUp(newPhone(), device(1, 'WEB'));
      const res = await login(phone, device(1, 'WEB')).expect(200);
      expect(res.body.data.refreshToken).toBeUndefined();
      const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
      const rt = cookies.find((c) => c.startsWith('lernova_rt='))!;
      const csrf = cookies.find((c) => c.startsWith('lernova_csrf='))!;
      expect(rt).toMatch(/HttpOnly/);
      expect(rt).toMatch(/Path=\/api\/v1\/auth/);
      expect(rt).toMatch(/SameSite=Strict/);
      const cookieHeader = [rt, csrf].map((c) => c.split(';')[0]).join('; ');
      const csrfValue = csrf.split(';')[0].split('=')[1];

      const noHeader = await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader)
        .send({})
        .expect(403);
      expect(noHeader.body.code).toBe('AUTH_CSRF_FAILED');
      await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader)
        .set('X-CSRF-Token', csrfValue)
        .send({})
        .expect(200);
    });

    it('rejects requests without a valid access token', async () => {
      const missing = await http.get('/api/v1/me').expect(401);
      expect(missing.body.code).toBe('UNAUTHENTICATED');
      await http.get('/api/v1/me').set('Authorization', 'Bearer not-a-token').expect(401);
      await http.get('/api/v1/health').expect(200);
    });
  });

  describe('password reset', () => {
    it('resets the password with a code and signs out every device', async () => {
      const { phone, session } = await signUp();
      await app.get(RedisService).client.flushall();
      const forgot = await http
        .post('/api/v1/auth/password/forgot')
        .send({ identifier: phone })
        .expect(200);
      await http
        .post('/api/v1/auth/password/reset')
        .send({
          verificationId: forgot.body.data.verificationId,
          code: otp.lastCodeFor(e164(phone)),
          newPassword: 'new-secret-for-sara-2026',
        })
        .expect(204);

      await http
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(401);
      await login(phone, device(1)).expect(401);
      const ok = await login(phone, device(1), 'new-secret-for-sara-2026').expect(200);
      expect(ok.body.data.status).toBe('AUTHENTICATED');
    });

    it('answers 404 for an unknown account', async () => {
      const res = await http
        .post('/api/v1/auth/password/forgot')
        .send({ identifier: newPhone() })
        .expect(404);
      expect(res.body.code).toBe('AUTH_ACCOUNT_NOT_FOUND');
    });
  });

  describe('second identifier', () => {
    it('adds a verified email to a phone account', async () => {
      const { session } = await signUp();
      const auth = { Authorization: `Bearer ${session.accessToken}` };
      const email = `student${phoneCounter}@example.com`;
      const started = await http
        .post('/api/v1/me/identifiers')
        .set(auth)
        .send({ identifier: email })
        .expect(200);
      expect(started.body.data.channel).toBe('EMAIL');
      const confirmed = await http
        .post('/api/v1/me/identifiers/confirm')
        .set(auth)
        .send({ verificationId: started.body.data.verificationId, code: otp.lastCodeFor(email) })
        .expect(200);
      expect(confirmed.body.data).toMatchObject({ email, emailVerified: true });

      const again = await http
        .post('/api/v1/me/identifiers')
        .set(auth)
        .send({ identifier: 'other@example.com' })
        .expect(409);
      expect(again.body.code).toBe('AUTH_IDENTIFIER_ALREADY_SET');
    });

    it("cannot take another account's identifier", async () => {
      const { phone: taken } = await signUp();
      await app.get(RedisService).client.flushall();
      const email = `owner${phoneCounter}@example.com`;
      const reg = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Email Owner',
          identifier: email,
          password: PASSWORD,
          locale: 'en',
          acceptTerms: true,
          device: device(3),
        })
        .expect(201);
      const emailUser = await http
        .post('/api/v1/auth/otp/verify')
        .send({
          verificationId: reg.body.data.challenge.verificationId,
          code: otp.lastCodeFor(email),
          device: device(3),
        })
        .expect(200);
      const res = await http
        .post('/api/v1/me/identifiers')
        .set('Authorization', `Bearer ${emailUser.body.data.accessToken}`)
        .send({ identifier: taken })
        .expect(409);
      expect(res.body.code).toBe('AUTH_IDENTIFIER_TAKEN');
    });
  });
});
