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

// Centers (M5.1, D96): the center application, branches and rooms, and center plans.

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `centers-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('centers', () => {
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
    const email = `centers-${n}@example.com`;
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

  async function approve(workspaceId: string) {
    await http
      .post(`/api/v1/admin/workspaces/${workspaceId}/approve`)
      .set(auth(admin.token))
      .send({})
      .expect(200);
  }

  /** An approved center, through the real application and review. */
  async function approvedCenter() {
    const user = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/center-application')
      .set(auth(user.token))
      .send({
        workspaceName: `Nour center ${counter}`,
        slug: `centers-nour-${counter}`,
        phone: '01012345678',
        governorate: 'GIZA',
      })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await approve(workspaceId);
    return { user, workspaceId, as: auth(user.token, workspaceId) };
  }

  const branch = (name: string) => ({ name, governorate: 'GIZA', area: 'Dokki', mapUrl: '' });

  it('takes a center application, reviews it and starts the centers trial', async () => {
    const user = await signUp('TEACHER');
    const bad = await http
      .post('/api/v1/center-application')
      .set(auth(user.token))
      .send({ workspaceName: 'Al Nour', slug: `centers-x-${counter}`, governorate: 'NOWHERE' })
      .expect(400);
    const fields = bad.body.errors.map((e: { field: string }) => e.field).sort();
    expect(fields).toEqual(['governorate', 'phone']);

    const slug = `centers-alnour-${counter}`;
    const res = await http
      .post('/api/v1/center-application')
      .set(auth(user.token))
      .send({ workspaceName: 'Al Nour', slug, phone: '01012345678', governorate: 'CAIRO' })
      .expect(201);
    expect(res.body.data).toMatchObject({
      workspace: { type: 'CENTER', status: 'PENDING_APPROVAL', slug },
      contactPhone: '+201012345678',
      governorate: 'CAIRO',
    });
    const workspaceId = res.body.data.workspace.id as string;

    // One center per account, but the same account may also teach on its own.
    const again = await http
      .post('/api/v1/center-application')
      .set(auth(user.token))
      .send({
        workspaceName: 'Second',
        slug: `centers-b-${counter}`,
        phone: '01012345678',
        governorate: 'CAIRO',
      })
      .expect(409);
    expect(again.body.code).toBe('CENTER_WORKSPACE_EXISTS');
    await http
      .post('/api/v1/teacher-application')
      .set(auth(user.token))
      .send({ workspaceName: 'My own classes', slug: `centers-own-${counter}` })
      .expect(201);
    const mineTeacher = await http
      .get('/api/v1/teacher-application')
      .set(auth(user.token))
      .expect(200);
    expect(mineTeacher.body.data.workspace.type).toBe('TEACHER');
    const mineCenter = await http
      .get('/api/v1/center-application')
      .set(auth(user.token))
      .expect(200);
    expect(mineCenter.body.data.workspace.id).toBe(workspaceId);

    // The address check knows which application it is for.
    const own = await http
      .get('/api/v1/workspaces/slug-availability')
      .query({ slug, type: 'CENTER' })
      .set(auth(user.token))
      .expect(200);
    expect(own.body.data.available).toBe(true);

    // Edit while waiting: the governorate changes too.
    const edited = await http
      .patch('/api/v1/center-application')
      .set(auth(user.token))
      .send({ workspaceName: 'Al Nour academy', slug, phone: '01012345678', governorate: 'GIZA' })
      .expect(200);
    expect(edited.body.data.governorate).toBe('GIZA');

    const list = await http
      .get('/api/v1/admin/workspaces')
      .query({ type: 'CENTER', q: 'Al Nour academy' })
      .set(auth(admin.token))
      .expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ type: 'CENTER', governorate: 'GIZA' });
    const teachers = await http
      .get('/api/v1/admin/workspaces')
      .query({ type: 'TEACHER', q: 'Al Nour academy' })
      .set(auth(admin.token))
      .expect(200);
    expect(teachers.body.data).toHaveLength(0);

    await approve(workspaceId);
    const billing = await http
      .get('/api/v1/workspace/billing')
      .set(auth(user.token, workspaceId))
      .expect(200);
    expect(billing.body.data.state).toBe('TRIAL');
    expect(billing.body.data.current.plan.code).toBe('CENTER_TRIAL');
    expect(billing.body.data.current.limits.maxBranches).toBe(2);
    const detail = await http
      .get(`/api/v1/admin/workspaces/${workspaceId}`)
      .set(auth(admin.token))
      .expect(200);
    expect(detail.body.data.branchCount).toBe(0);
  });

  it('keeps branches within the plan and rooms within their branch', async () => {
    const center = await approvedCenter();
    const empty = await http.get('/api/v1/workspace/branches').set(center.as).expect(200);
    expect(empty.body.data).toEqual({ branches: [], usage: { used: 0, limit: 2 } });

    const dokki = await http
      .post('/api/v1/workspace/branches')
      .set(center.as)
      .send({ ...branch('Dokki'), phone: '01112345678', address: '12 Tahrir street' })
      .expect(201);
    expect(dokki.body.data).toMatchObject({
      name: 'Dokki',
      governorate: 'GIZA',
      area: 'Dokki',
      phone: '+201112345678',
      mapUrl: null,
      rooms: 0,
      seats: 0,
      roomList: [],
    });
    const dokkiId = dokki.body.data.id as string;

    const dup = await http
      .post('/api/v1/workspace/branches')
      .set(center.as)
      .send(branch('dokki'))
      .expect(409);
    expect(dup.body.code).toBe('BRANCH_NAME_TAKEN');
    await http
      .post('/api/v1/workspace/branches')
      .set(center.as)
      .send({ ...branch('Maadi'), mapUrl: 'javascript:alert(1)' })
      .expect(400);
    const maadi = await http
      .post('/api/v1/workspace/branches')
      .set(center.as)
      .send({ ...branch('Maadi'), governorate: 'CAIRO', mapUrl: 'https://maps.app.goo.gl/abc' })
      .expect(201);
    const full = await http
      .post('/api/v1/workspace/branches')
      .set(center.as)
      .send(branch('Haram'))
      .expect(403);
    expect(full.body.code).toBe('PLAN_LIMIT_REACHED');

    // An archived branch frees its place; bringing it back needs one again.
    await http
      .post(`/api/v1/workspace/branches/${maadi.body.data.id}/archive`)
      .set(center.as)
      .expect(201);
    await http.post('/api/v1/workspace/branches').set(center.as).send(branch('Haram')).expect(201);
    const back = await http
      .post(`/api/v1/workspace/branches/${maadi.body.data.id}/restore`)
      .set(center.as)
      .expect(403);
    expect(back.body.code).toBe('PLAN_LIMIT_REACHED');
    const archived = await http
      .get('/api/v1/workspace/branches')
      .query({ archived: 'true' })
      .set(center.as)
      .expect(200);
    expect(archived.body.data.branches.map((b: { name: string }) => b.name)).toEqual(['Maadi']);
    expect(archived.body.data.usage).toEqual({ used: 2, limit: 2 });

    // Rooms.
    await http
      .post(`/api/v1/workspace/branches/${dokkiId}/rooms`)
      .set(center.as)
      .send({ name: 'Hall A', seats: 40 })
      .expect(201);
    const withB = await http
      .post(`/api/v1/workspace/branches/${dokkiId}/rooms`)
      .set(center.as)
      .send({ name: 'Hall B', seats: 25 })
      .expect(201);
    expect(withB.body.data).toMatchObject({ rooms: 2, seats: 65 });
    const roomDup = await http
      .post(`/api/v1/workspace/branches/${dokkiId}/rooms`)
      .set(center.as)
      .send({ name: 'hall a', seats: 10 })
      .expect(409);
    expect(roomDup.body.code).toBe('ROOM_NAME_TAKEN');
    await http
      .post(`/api/v1/workspace/branches/${dokkiId}/rooms`)
      .set(center.as)
      .send({ name: 'Hall C', seats: 0 })
      .expect(400);
    const hallB = withB.body.data.roomList.find((r: { name: string }) => r.name === 'Hall B');
    const changed = await http
      .patch(`/api/v1/workspace/rooms/${hallB.id}`)
      .set(center.as)
      .send({ name: 'Hall B', seats: 30 })
      .expect(200);
    expect(changed.body.data.seats).toBe(70);
    const archivedRoom = await http
      .post(`/api/v1/workspace/rooms/${hallB.id}/archive`)
      .set(center.as)
      .expect(201);
    expect(archivedRoom.body.data).toMatchObject({ rooms: 1, seats: 40 });
    expect(archivedRoom.body.data.roomList.map((r: { name: string }) => r.name)).toEqual([
      'Hall A',
      'Hall B',
    ]);
    const listed = await http.get('/api/v1/workspace/branches').set(center.as).expect(200);
    expect(
      listed.body.data.branches.map((b: { name: string; rooms: number; seats: number }) => [
        b.name,
        b.rooms,
        b.seats,
      ]),
    ).toEqual([
      ['Dokki', 1, 40],
      ['Haram', 0, 0],
    ]);

    // An archived branch takes no new rooms.
    await http.post(`/api/v1/workspace/branches/${dokkiId}/archive`).set(center.as).expect(201);
    const closed = await http
      .post(`/api/v1/workspace/branches/${dokkiId}/rooms`)
      .set(center.as)
      .send({ name: 'Hall D', seats: 10 })
      .expect(409);
    expect(closed.body.code).toBe('BRANCH_ARCHIVED');

    // Another center sees nothing of it; a teacher's workspace has no branches.
    const other = await approvedCenter();
    await http.get(`/api/v1/workspace/branches/${dokkiId}`).set(other.as).expect(404);
    await http.post(`/api/v1/workspace/rooms/${hallB.id}/restore`).set(other.as).expect(404);
    const teacher = await signUp('TEACHER');
    const t = await http
      .post('/api/v1/teacher-application')
      .set(auth(teacher.token))
      .send({ workspaceName: 'Physics room', slug: `centers-t-${counter}` })
      .expect(201);
    await approve(t.body.data.workspace.id);
    const refused = await http
      .get('/api/v1/workspace/branches')
      .set(auth(teacher.token, t.body.data.workspace.id))
      .expect(403);
    expect(refused.body.code).toBe('CENTER_ONLY');

    const detail = await http
      .get(`/api/v1/admin/workspaces/${center.workspaceId}`)
      .set(auth(admin.token))
      .expect(200);
    expect(detail.body.data.branchCount).toBe(1);
    const audit = await owner.pool.query(
      `select action from audit_logs where workspace_id = $1 and action like 'centers.%' order by occurred_at`,
      [center.workspaceId],
    );
    expect(new Set(audit.rows.map((r: { action: string }) => r.action))).toEqual(
      new Set([
        'centers.branch.create',
        'centers.branch.archive',
        'centers.room.create',
        'centers.room.update',
        'centers.room.archive',
      ]),
    );
  });

  it('sells center plans to centers only', async () => {
    const res = await http
      .post('/api/v1/admin/plans')
      .set(auth(admin.token))
      .send({
        code: `CENTERS_PLUS_${counter}`,
        nameAr: 'مراكز بلس',
        nameEn: 'Centers plus',
        audience: 'CENTER',
        maxStudents: 1000,
        maxStorageGb: 50,
        maxAssistants: 10,
        maxBranches: 5,
        prices: { '1': 100_000 },
      })
      .expect(201);
    expect(res.body.data).toMatchObject({ audience: 'CENTER', limits: { maxBranches: 5 } });
    const centerPlan = res.body.data.id as string;
    const teacherPlan = await http
      .post('/api/v1/admin/plans')
      .set(auth(admin.token))
      .send({
        code: `CENTERS_TEACH_${counter}`,
        nameAr: 'مدرس',
        nameEn: 'Teacher',
        maxStudents: 200,
        maxStorageGb: 20,
        maxAssistants: 2,
        maxBranches: 4,
        prices: { '1': 30_000 },
      })
      .expect(201);
    // Branches mean nothing to a teacher's plan.
    expect(teacherPlan.body.data).toMatchObject({
      audience: 'TEACHER',
      limits: { maxBranches: 0 },
    });

    const center = await approvedCenter();
    const payment = { amountPiasters: 100_000, method: 'CASH' };
    const wrong = await http
      .post(`/api/v1/admin/workspaces/${center.workspaceId}/subscriptions`)
      .set(auth(admin.token))
      .send({ planId: teacherPlan.body.data.id, periodMonths: 1, payment })
      .expect(400);
    expect(wrong.body.errors[0]).toMatchObject({ field: 'planId', code: 'INVALID' });
    await http
      .post(`/api/v1/admin/workspaces/${center.workspaceId}/subscriptions`)
      .set(auth(admin.token))
      .send({ planId: centerPlan, periodMonths: 1, payment })
      .expect(201);
    // More branches than the trial: an upgrade, in force at once.
    const usage = await http.get('/api/v1/workspace/branches').set(center.as).expect(200);
    expect(usage.body.data.usage.limit).toBe(5);
  });
});
