import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { MAIL_SENDER } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';

// Plans, subscriptions, limits (D24–D28, D64) and the academic taxonomy (D11, R7).

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
const DAY = 86_400_000;
let counter = 0;
const device = (n: number) => ({
  id: `billing-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('billing and taxonomy', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const otp: OtpMessage[] = [];
  let appDb: TestDatabase;
  let owner: TestDatabase;
  let admin: { token: string };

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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => (otp.push(m), Promise.resolve()) })
      .overrideProvider(MAIL_SENDER)
      .useValue({ send: () => Promise.resolve() })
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
    // Rate limits were cleared; the admin's TOTP session is per test.
    const user = await signUp();
    const { secret } = await createPlatformAdmin(appDb.db, user.email, ENCRYPTION_KEY);
    await http
      .post('/api/v1/admin/session/verify')
      .set(auth(user.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    admin = user;
  });

  const auth = (token: string, workspaceId?: string) => ({
    Authorization: `Bearer ${token}`,
    ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {}),
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER' = 'STUDENT') {
    const n = ++counter;
    const email = `billing-${n}@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `Person ${n}`,
        identifier: email,
        password: PASSWORD,
        locale: 'en',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.findLast((m) => m.destination === email)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return { email, token: verified.body.data.accessToken as string };
  }

  /** An approved teacher workspace, through the real admin flow (starts the trial). */
  async function approvedTeacher() {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(auth(teacher.token))
      .send({ workspaceName: 'Chemistry hub', slug: `chem-${counter}` })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await http
      .post(`/api/v1/admin/workspaces/${workspaceId}/approve`)
      .set(auth(admin.token))
      .send({})
      .expect(200);
    return { teacher, workspaceId };
  }

  async function createPlan(code: string, maxStudents: number, maxAssistants: number) {
    const res = await http
      .post('/api/v1/admin/plans')
      .set(auth(admin.token))
      .send({
        code,
        nameAr: `باقة ${code}`,
        nameEn: `${code} plan`,
        maxStudents,
        maxStorageGb: 20,
        maxAssistants,
        prices: { '1': 30_000, '12': 300_000 },
      })
      .expect(201);
    return res.body.data.id as string;
  }

  const buy = (workspaceId: string, planId: string, periodMonths = 1) =>
    http
      .post(`/api/v1/admin/workspaces/${workspaceId}/subscriptions`)
      .set(auth(admin.token))
      .send({
        planId,
        periodMonths,
        payment: { amountPiasters: 30_000, method: 'INSTAPAY', reference: 'TX-1' },
      });

  describe('subscriptions', () => {
    it('starts a 3-month trial on approval with its limits', async () => {
      const { teacher, workspaceId } = await approvedTeacher();
      const access = await http
        .get('/api/v1/workspace')
        .set(auth(teacher.token, workspaceId))
        .expect(200);
      expect(access.body.data.subscription.state).toBe('TRIAL');

      const billing = await http
        .get('/api/v1/workspace/billing')
        .set(auth(teacher.token, workspaceId))
        .expect(200);
      expect(billing.body.data).toMatchObject({
        state: 'TRIAL',
        current: {
          isTrial: true,
          limits: { maxStudents: 100, maxStorageGb: 10, maxAssistants: 1 },
        },
        usage: { assistants: { used: 0, limit: 1, level: 'OK' } },
      });
      const days = (Date.parse(billing.body.data.current.endsAt) - Date.now()) / DAY;
      expect(days).toBeGreaterThan(88);
      expect(days).toBeLessThan(93);
    });

    it('enforces the assistant limit, counting open invitations', async () => {
      const { teacher, workspaceId } = await approvedTeacher();
      const invite = (email: string) =>
        http
          .post('/api/v1/workspace/invitations')
          .set(auth(teacher.token, workspaceId))
          .send({ email, roleIds: [], extraPermissions: ['students.view'] });
      await invite('first.assistant@example.com').expect(201);
      // Re-inviting the same address replaces the open invitation, so it still fits.
      await invite('first.assistant@example.com').expect(201);
      const full = await invite('second.assistant@example.com').expect(403);
      expect(full.body).toMatchObject({
        code: 'PLAN_LIMIT_REACHED',
        resource: 'assistants',
        used: 1,
        limit: 1,
      });
    });

    it('upgrades at once, queues renewals and downgrades, and keeps old versions', async () => {
      const { teacher, workspaceId } = await approvedTeacher();
      const pro = await createPlan(`PRO_${counter}`, 500, 3);
      const small = await createPlan(`SMALL_${counter}`, 50, 1);

      // A bigger plan than the trial: starts now.
      const upgraded = await buy(workspaceId, pro).expect(201);
      expect(upgraded.body.data.state).toBe('ACTIVE');
      expect(upgraded.body.data.current.plan.id).toBe(pro);
      expect(upgraded.body.data.payments[0]).toMatchObject({
        amountPiasters: 30_000,
        method: 'INSTAPAY',
      });
      const proEnd = upgraded.body.data.current.endsAt as string;

      // The same plan again: a renewal that starts when the current one ends.
      const renewed = await buy(workspaceId, pro).expect(201);
      expect(renewed.body.data.next).toMatchObject({ startsAt: proEnd });
      const renewalEnd = renewed.body.data.next.endsAt as string;

      // A smaller plan: starts after everything already paid.
      const downgraded = await buy(workspaceId, small).expect(201);
      expect(downgraded.body.data.current.plan.id).toBe(pro);
      expect(downgraded.body.data.history.map((s: { startsAt: string }) => s.startsAt)).toContain(
        renewalEnd,
      );

      // The access cache follows the purchase.
      const access = await http
        .get('/api/v1/workspace')
        .set(auth(teacher.token, workspaceId))
        .expect(200);
      expect(access.body.data.subscription.state).toBe('ACTIVE');

      // New limits apply to new purchases only (W7).
      await http
        .put(`/api/v1/admin/plans/${pro}/version`)
        .set(auth(admin.token))
        .send({ maxStudents: 900, maxStorageGb: 20, maxAssistants: 3, prices: { '1': 40_000 } })
        .expect(200);
      const view = await http
        .get(`/api/v1/admin/workspaces/${workspaceId}/billing`)
        .set(auth(admin.token))
        .expect(200);
      expect(view.body.data.current).toMatchObject({
        plan: { version: 1 },
        limits: { maxStudents: 500 },
      });

      // An even bigger plan starts now and cancels what was queued.
      const max = await createPlan(`MAX_${counter}`, 2000, 10);
      const replaced = await buy(workspaceId, max).expect(201);
      expect(replaced.body.data.current.plan.id).toBe(max);
      expect(replaced.body.data.next).toBeNull();
      expect(
        replaced.body.data.history.filter((s: { canceledAt: string | null }) => s.canceledAt),
      ).toHaveLength(2);
    });

    it('validates plans and periods', async () => {
      const { workspaceId } = await approvedTeacher();
      const code = `DUP_${counter}`;
      await createPlan(code, 100, 1);
      const dup = await http
        .post('/api/v1/admin/plans')
        .set(auth(admin.token))
        .send({
          code,
          nameAr: 'x x',
          nameEn: 'x x',
          maxStudents: 1,
          maxStorageGb: 1,
          maxAssistants: 0,
          prices: {},
        })
        .expect(400);
      expect(dup.body.errors).toContainEqual({ field: 'code', code: 'TAKEN' });

      const plan = await createPlan(`P_${counter}`, 300, 2);
      // 3 months is not offered by this plan.
      await buy(workspaceId, plan, 3).expect(400);
      await buy(workspaceId, '0190a000-0000-7000-8000-0000000000ff').expect(404);
    });

    it('blocks adding staff after the grace period but keeps reading', async () => {
      const { teacher, workspaceId } = await approvedTeacher();
      await owner.pool.query(
        `update workspace_subscriptions
           set starts_at = now() - interval '100 days', ends_at = now() - interval '8 days'
         where workspace_id = $1`,
        [workspaceId],
      );
      await app.get(RedisService).client.flushall();
      const access = await http
        .get('/api/v1/workspace')
        .set(auth(teacher.token, workspaceId))
        .expect(200);
      expect(access.body.data.subscription.state).toBe('EXPIRED');
      const blocked = await http
        .post('/api/v1/workspace/invitations')
        .set(auth(teacher.token, workspaceId))
        .send({ email: 'late@example.com', roleIds: [], extraPermissions: [] })
        .expect(403);
      expect(blocked.body).toMatchObject({
        code: 'SUBSCRIPTION_INACTIVE',
        subscriptionState: 'EXPIRED',
      });
      await http.get('/api/v1/workspace/roles').set(auth(teacher.token, workspaceId)).expect(200);
    });
  });

  describe('taxonomy', () => {
    it('serves the seeded tree publicly with an ETag', async () => {
      const res = await http.get('/api/v1/taxonomy').expect(200);
      const tree = res.body.data;
      expect(tree.systems.map((s: { code: string }) => s.code)).toEqual([
        'GENERAL',
        'AZHAR',
        'EGYPTIAN_BACCALAUREATE',
        'BRITISH',
        'AMERICAN',
      ]);
      const general = tree.systems[0];
      expect(general.stages.map((s: { code: string }) => s.code)).toEqual([
        'KINDERGARTEN',
        'PRIMARY',
        'PREPARATORY',
        'SECONDARY',
      ]);
      expect(general.stages[3].grades.map((g: { nameAr: string }) => g.nameAr)).toEqual([
        'الصف الأول الثانوي',
        'الصف الثاني الثانوي',
        'الصف الثالث الثانوي',
      ]);
      expect(tree.subjects.length).toBeGreaterThanOrEqual(20);
      expect(tree.academicYears).toContainEqual(
        expect.objectContaining({ label: '2026/2027', isCurrent: true }),
      );

      await http.get('/api/v1/taxonomy').set('If-None-Match', res.headers['etag']).expect(304);
    });

    it('lets the admin add and deactivate items; the public tree follows', async () => {
      const code = `ASTRONOMY_${counter}`;
      const created = await http
        .post('/api/v1/admin/taxonomy/subjects')
        .set(auth(admin.token))
        .send({ code, nameAr: 'الفلك', nameEn: 'Astronomy' })
        .expect(201);
      const id = created.body.data.id as string;
      const before = await http.get('/api/v1/taxonomy').expect(200);
      expect(before.body.data.subjects.map((s: { code: string }) => s.code)).toContain(code);

      await http
        .patch(`/api/v1/admin/taxonomy/subjects/${id}`)
        .set(auth(admin.token))
        .send({ isActive: false })
        .expect(204);
      const after = await http.get('/api/v1/taxonomy').expect(200);
      expect(after.body.data.subjects.map((s: { code: string }) => s.code)).not.toContain(code);
      const full = await http.get('/api/v1/admin/taxonomy').set(auth(admin.token)).expect(200);
      expect(full.body.data.subjects).toContainEqual(
        expect.objectContaining({ code, isActive: false }),
      );

      const dup = await http
        .post('/api/v1/admin/taxonomy/subjects')
        .set(auth(admin.token))
        .send({ code, nameAr: 'x', nameEn: 'x' })
        .expect(400);
      expect(dup.body.errors).toContainEqual({ field: 'code', code: 'TAKEN' });
      await http
        .post('/api/v1/admin/taxonomy/stages')
        .set(auth(admin.token))
        .send({ code: 'NEW_STAGE', nameAr: 'x', nameEn: 'x' })
        .expect(400);
    });

    it('lets the admin add a school year and make another one current', async () => {
      const tree = async () =>
        (await http.get('/api/v1/admin/taxonomy').set(auth(admin.token)).expect(200)).body.data
          .academicYears as { id: string; label: string; isCurrent: boolean }[];
      const was = (await tree()).find((y) => y.isCurrent)!;
      const label = `${2100 + counter}/${2101 + counter}`;
      await http
        .post('/api/v1/admin/taxonomy/academic-years')
        .set(auth(admin.token))
        .send({ label, startsOn: `${2100 + counter}-09-01`, endsOn: `${2101 + counter}-06-30` })
        .expect(204);
      const added = (await tree()).find((y) => y.label === label)!;
      expect(added.isCurrent).toBe(false);

      await http
        .post(`/api/v1/admin/taxonomy/academic-years/${added.id}/current`)
        .set(auth(admin.token))
        .expect(204);
      const years = await tree();
      expect(years.filter((y) => y.isCurrent).map((y) => y.id)).toEqual([added.id]);

      await http
        .post('/api/v1/admin/taxonomy/academic-years/00000000-0000-7000-8000-000000000000/current')
        .set(auth(admin.token))
        .expect(404);
      // Leave the seeded year current for the other tests.
      await http
        .post(`/api/v1/admin/taxonomy/academic-years/${was.id}/current`)
        .set(auth(admin.token))
        .expect(204);
    });

    it('lets a student pick an active grade', async () => {
      const tree = (await http.get('/api/v1/taxonomy').expect(200)).body.data;
      const gradeId = tree.systems[0].stages[3].grades[2].id as string;
      const student = await signUp();
      const empty = await http
        .get('/api/v1/me/student-profile')
        .set(auth(student.token))
        .expect(200);
      expect(empty.body.data).toEqual({ gradeLevelId: null });
      await http
        .patch('/api/v1/me/student-profile')
        .set(auth(student.token))
        .send({ gradeLevelId: gradeId })
        .expect(200);
      expect(
        (await http.get('/api/v1/me/student-profile').set(auth(student.token))).body.data
          .gradeLevelId,
      ).toBe(gradeId);

      const missing = await http
        .patch('/api/v1/me/student-profile')
        .set(auth(student.token))
        .send({ gradeLevelId: '0190a000-0000-7000-8000-0000000000ff' })
        .expect(404);
      expect(missing.body.code).toBe('GRADE_NOT_FOUND');

      const teacher = await signUp('TEACHER');
      await http
        .patch('/api/v1/me/student-profile')
        .set(auth(teacher.token))
        .send({ gradeLevelId: gradeId })
        .expect(403);
    });
  });
});
