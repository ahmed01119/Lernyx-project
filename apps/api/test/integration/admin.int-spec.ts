import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';

// Super Admin: TOTP second factor, teacher review, platform-wide visibility (M0.5, D51 AU3).

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `admin-device-${n}-${'z'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('platform administration', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let mail: Capture<MailMessage>;
  let appDb: TestDatabase;
  let owner: TestDatabase;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: ENCRYPTION_KEY,
      COOKIE_SECURE: 'false',
    });
    otp = new Capture<OtpMessage>();
    mail = new Capture<MailMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(mail)
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    appDb = connect(inject('appDatabaseUrl'));
    owner = connect(inject('ownerDatabaseUrl'));
  });

  afterAll(async () => {
    await app.close();
    await appDb.pool.end();
    await owner.pool.end();
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER' = 'STUDENT', n = ++counter) {
    const email = `admin-test-${n}@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `Person ${n}`,
        identifier: email,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.sent.findLast((m) => m.destination === email)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return { email, n, token: verified.body.data.accessToken as string };
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** A Super Admin who has passed TOTP on their session. */
  async function verifiedAdmin() {
    const admin = await signUp();
    const { secret } = await createPlatformAdmin(appDb.db, admin.email, ENCRYPTION_KEY);
    await http
      .post('/api/v1/admin/session/verify')
      .set(auth(admin.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    return { ...admin, secret };
  }

  async function application() {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(auth(teacher.token))
      .send({ workspaceName: `Teacher ${teacher.n}`, slug: `teacher-admin-${teacher.n}` })
      .expect(201);
    return { teacher, workspaceId: res.body.data.workspace.id as string };
  }

  describe('second factor', () => {
    it('hides admin endpoints from everyone else', async () => {
      const user = await signUp();
      await http.get('/api/v1/admin/dashboard').set(auth(user.token)).expect(404);
      const session = await http.get('/api/v1/admin/session').set(auth(user.token)).expect(200);
      expect(session.body.data).toEqual({ isAdmin: false, mfaVerified: false, mfaExpiresAt: null });
    });

    it('requires a TOTP code per session and refuses replays', async () => {
      const admin = await signUp();
      const { secret } = await createPlatformAdmin(appDb.db, admin.email, ENCRYPTION_KEY);

      const blocked = await http.get('/api/v1/admin/dashboard').set(auth(admin.token)).expect(403);
      expect(blocked.body.code).toBe('ADMIN_MFA_REQUIRED');

      const wrong = await http
        .post('/api/v1/admin/session/verify')
        .set(auth(admin.token))
        .send({ code: '000000' })
        .expect(401);
      expect(wrong.body.code).toBe('ADMIN_MFA_INVALID');

      const code = totpCode(secret, totpStep(Date.now()));
      const ok = await http
        .post('/api/v1/admin/session/verify')
        .set(auth(admin.token))
        .send({ code })
        .expect(200);
      expect(ok.body.data).toMatchObject({ isAdmin: true, mfaVerified: true });
      await http.get('/api/v1/admin/dashboard').set(auth(admin.token)).expect(200);

      // The same code cannot be used again, e.g. on a second device.
      const other = await http
        .post('/api/v1/auth/login')
        .send({ identifier: admin.email, password: PASSWORD, device: device(admin.n) })
        .expect(200);
      const otherToken = other.body.data.accessToken as string;
      await http.get('/api/v1/admin/dashboard').set(auth(otherToken)).expect(403);
      await http
        .post('/api/v1/admin/session/verify')
        .set(auth(otherToken))
        .send({ code })
        .expect(401);

      const me = await http.get('/api/v1/me').set(auth(admin.token)).expect(200);
      expect(me.body.data.roles).toContain('PLATFORM_ADMIN');
      // Stored encrypted, never as the plain key.
      const stored = await owner.pool.query<{ totp_secret: string }>(
        'select totp_secret from platform_admins pa join users u on u.id = pa.user_id where u.email = $1',
        [admin.email],
      );
      expect(stored.rows[0].totp_secret).not.toContain(secret);
    });

    it('locks TOTP attempts after 5 failures', async () => {
      const admin = await signUp();
      await createPlatformAdmin(appDb.db, admin.email, ENCRYPTION_KEY);
      for (let i = 0; i < 5; i++) {
        await http
          .post('/api/v1/admin/session/verify')
          .set(auth(admin.token))
          .send({ code: '111111' })
          .expect(401);
      }
      await http
        .post('/api/v1/admin/session/verify')
        .set(auth(admin.token))
        .send({ code: '111111' })
        .expect(429);
    });
  });

  describe('accounts and their devices', () => {
    it('finds any account and signs a device out of it, leaving a record', async () => {
      const admin = await verifiedAdmin();
      const student = await signUp();
      const find = (identifier: string, token = admin.token) =>
        http.post('/api/v1/admin/accounts/find').set(auth(token)).send({ identifier });

      await find(student.email, student.token).expect(404);
      const missing = await find('nobody-here@example.com').expect(404);
      expect(missing.body.code).toBe('AUTH_ACCOUNT_NOT_FOUND');

      const { id, devices } = (await find(` ${student.email.toUpperCase()} `).expect(200)).body
        .data as { id: string; devices: { id: string; label: string }[] };
      expect(devices).toEqual([expect.objectContaining({ label: device(student.n).label })]);

      const path = `/api/v1/admin/accounts/${id}/devices/${devices[0].id}`;
      await http.delete(path).set(auth(student.token)).expect(404);
      // A device of another account.
      const { id: adminId } = (await find(admin.email).expect(200)).body.data as { id: string };
      await http
        .delete(`/api/v1/admin/accounts/${adminId}/devices/${devices[0].id}`)
        .set(auth(admin.token))
        .expect(404);
      await http.delete(path).set(auth(admin.token)).expect(204);
      const again = await http.delete(path).set(auth(admin.token)).expect(404);
      expect(again.body.code).toBe('DEVICE_NOT_FOUND');
      expect((await find(student.email).expect(200)).body.data.devices).toEqual([]);

      const open = await owner.pool.query(
        'select 1 from user_sessions where device_id = $1 and revoked_at is null',
        [devices[0].id],
      );
      expect(open.rowCount).toBe(0);
      const log = await owner.pool.query(
        `select actor_type, actor_user_id, after from audit_logs
          where action = 'user.device.remove' and entity_id = $1`,
        [devices[0].id],
      );
      expect(log.rows).toEqual([
        { actor_type: 'PLATFORM_ADMIN', actor_user_id: adminId, after: { userId: id } },
      ]);
    });
  });

  describe('teacher review', () => {
    it('approves an application; the teacher can start at once', async () => {
      const admin = await verifiedAdmin();
      const { teacher, workspaceId } = await application();

      const queue = await http
        .get('/api/v1/admin/workspaces')
        .query({ status: 'PENDING_APPROVAL', q: teacher.email })
        .set(auth(admin.token))
        .expect(200);
      expect(queue.body.data).toEqual([
        expect.objectContaining({
          id: workspaceId,
          owner: expect.objectContaining({ email: teacher.email }),
        }),
      ]);

      await http
        .get('/api/v1/workspace')
        .set({ ...auth(teacher.token), 'X-Workspace-Id': workspaceId })
        .expect(403);
      const approved = await http
        .post(`/api/v1/admin/workspaces/${workspaceId}/approve`)
        .set(auth(admin.token))
        .send({})
        .expect(200);
      expect(approved.body.data).toMatchObject({
        status: 'ACTIVE',
        staffCount: 0,
        studentCount: 0,
      });
      expect(mail.sent.at(-1)).toMatchObject({ to: teacher.email });
      expect(mail.sent.at(-1)!.subject).toContain('تم قبول طلبك');

      // Access is refreshed immediately (no stale cache).
      await http
        .get('/api/v1/workspace')
        .set({ ...auth(teacher.token), 'X-Workspace-Id': workspaceId })
        .expect(200);

      const again = await http
        .post(`/api/v1/admin/workspaces/${workspaceId}/approve`)
        .set(auth(admin.token))
        .send({})
        .expect(409);
      expect(again.body).toMatchObject({
        code: 'WORKSPACE_STATUS_CONFLICT',
        currentStatus: 'ACTIVE',
      });

      const log = await http
        .get('/api/v1/admin/audit-logs')
        .query({ workspaceId, action: 'workspace.' })
        .set(auth(admin.token))
        .expect(200);
      expect(log.body.data.map((e: { action: string }) => e.action)).toEqual([
        'workspace.approve',
        'workspace.application.submit',
      ]);
      expect(log.body.data[0]).toMatchObject({
        actorType: 'PLATFORM_ADMIN',
        actorName: `Person ${admin.n}`,
      });
    });

    it('rejects with a reason the teacher sees, and suspends / reactivates', async () => {
      const admin = await verifiedAdmin();
      const first = await application();
      await http
        .post(`/api/v1/admin/workspaces/${first.workspaceId}/reject`)
        .set(auth(admin.token))
        .send({ reason: 'Please use your real name' })
        .expect(200);
      const mine = await http
        .get('/api/v1/teacher-application')
        .set(auth(first.teacher.token))
        .expect(200);
      expect(mine.body.data.workspace).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Please use your real name',
      });
      await http
        .post(`/api/v1/admin/workspaces/${first.workspaceId}/reject`)
        .set(auth(admin.token))
        .send({ reason: 'x' })
        .expect(400);

      const second = await application();
      const asTeacher = { ...auth(second.teacher.token), 'X-Workspace-Id': second.workspaceId };
      await http
        .post(`/api/v1/admin/workspaces/${second.workspaceId}/approve`)
        .set(auth(admin.token))
        .send({})
        .expect(200);
      await http.get('/api/v1/workspace').set(asTeacher).expect(200);
      await http
        .post(`/api/v1/admin/workspaces/${second.workspaceId}/suspend`)
        .set(auth(admin.token))
        .send({ reason: 'Unpaid subscription' })
        .expect(200);
      const suspended = await http.get('/api/v1/workspace').set(asTeacher).expect(403);
      expect(suspended.body.code).toBe('WORKSPACE_SUSPENDED');
      await http
        .post(`/api/v1/admin/workspaces/${second.workspaceId}/reactivate`)
        .set(auth(admin.token))
        .send({})
        .expect(200);
      await http.get('/api/v1/workspace').set(asTeacher).expect(200);
    });
  });

  it('shows platform numbers', async () => {
    const admin = await verifiedAdmin();
    await application();
    const res = await http.get('/api/v1/admin/dashboard').set(auth(admin.token)).expect(200);
    expect(res.body.data.users.total).toBeGreaterThanOrEqual(2);
    expect(res.body.data.workspaces.PENDING_APPROVAL).toBeGreaterThanOrEqual(1);
    expect(res.body.data).toHaveProperty('staffMembers');
  });

  it('does not let a tenant read other workspaces through the admin policies', async () => {
    const { workspaceId } = await application();
    const client = await appDb.pool.connect();
    try {
      await client.query('begin');
      // Without the platform-admin flag, nothing outside the scoped workspace is visible.
      const hidden = await client.query('select 1 from workspace_roles where workspace_id = $1', [
        workspaceId,
      ]);
      expect(hidden.rowCount).toBe(0);
      await client.query(`select set_config('app.platform_admin', 'on', true)`);
      const visible = await client.query('select 1 from workspace_roles where workspace_id = $1', [
        workspaceId,
      ]);
      expect(visible.rowCount).toBe(6);
      await client.query('rollback');
    } finally {
      client.release();
    }
  });
});
