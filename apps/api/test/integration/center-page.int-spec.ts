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

// A center's public page (M5.4a): open branches, shown teachers in the center's order, listed
// groups with their weekly times; hidden, suspended, archived and unlisted things left out; the
// cached page dropped by console changes; and the /t/ and /c/ addresses kept apart.

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `cpage-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('center public page', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const otp: OtpMessage[] = [];
  let appDb: TestDatabase;
  let owner: TestDatabase;
  let admin: { token: string };
  let gradeLevelId: string;
  let subjectId: string;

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
    gradeLevelId = (
      await owner.pool.query<{ id: string }>(
        `select id from grade_levels where is_active order by sort_order limit 1`,
      )
    ).rows[0].id;
    subjectId = (
      await owner.pool.query<{ id: string }>(`select id from subjects where code = 'PHYSICS'`)
    ).rows[0].id;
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
    const email = `cpage-${n}@example.com`;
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
        slug: `cpage-nour-${counter}`,
        phone: '01012345678',
        governorate: 'GIZA',
      })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await approve(workspaceId);
    return { user, workspaceId, as: auth(user.token, workspaceId) };
  }

  /** Invites `teacher` to the center and accepts; returns their member id. */
  async function branchWithRooms(as: ReturnType<typeof auth>) {
    const branch = await http
      .post('/api/v1/workspace/branches')
      .set(as)
      .send({ name: `Dokki ${counter}`, governorate: 'GIZA' })
      .expect(201);
    const id = branch.body.data.id as string;
    await http
      .post(`/api/v1/workspace/branches/${id}/rooms`)
      .set(as)
      .send({ name: 'A', seats: 10 })
      .expect(201);
    const full = await http
      .post(`/api/v1/workspace/branches/${id}/rooms`)
      .set(as)
      .send({ name: 'B', seats: 40 })
      .expect(201);
    const [small, large] = full.body.data.roomList as { id: string }[];
    return { branchId: id, small: small.id, large: large.id };
  }

  async function teacherUserId(as: ReturnType<typeof auth>, email: string) {
    const list = await http.get('/api/v1/workspace/teachers').set(as).expect(200);
    return list.body.data.teachers.find((t: { email: string }) => t.email === email)
      .userId as string;
  }

  const group = (over: Record<string, unknown>) => ({
    name: `Physics ${++counter}`,
    subjectId,
    gradeLevelId,
    capacity: 20,
    mode: 'IN_PERSON',
    paymentType: 'MONTHLY',
    pricePiasters: 30000,
    ...over,
  });

  /** Saturday 16:00 for 90 minutes, unless told otherwise. */
  const slot = (over: Record<string, unknown> = {}) => ({
    weekday: 6,
    startMinute: 960,
    durationMinutes: 90,
    ...over,
  });

  /** A center with a branch, two rooms (10 and 40 seats) and two teachers. */
  async function setUp() {
    const center = await approvedCenter();
    const places = await branchWithRooms(center.as);
    const a = await signUp('TEACHER');
    const b = await signUp('TEACHER');
    await joinAsTeacher(center, a);
    await joinAsTeacher(center, b);
    return {
      center,
      ...places,
      a: {
        ...a,
        id: await teacherUserId(center.as, a.email),
        as: auth(a.token, center.workspaceId),
      },
      b: {
        ...b,
        id: await teacherUserId(center.as, b.email),
        as: auth(b.token, center.workspaceId),
      },
    };
  }

  async function newGroup(as: ReturnType<typeof auth>, body: Record<string, unknown>) {
    const res = await http.post('/api/v1/workspace/groups').set(as).send(body).expect(201);
    return res.body.data as { id: string; name: string };
  }

  async function joinAsTeacher(
    center: { workspaceId: string; as: ReturnType<typeof auth> },
    teacher: { email: string; token: string },
  ) {
    await http
      .post('/api/v1/workspace/teachers')
      .set(center.as)
      .send({ email: teacher.email, subjectIds: [subjectId], gradeLevelIds: [gradeLevelId] })
      .expect(201);
    const mine = await http.get('/api/v1/me/invitations').set(auth(teacher.token)).expect(200);
    const invitation = mine.body.data.find(
      (i: { workspace: { id: string } }) => i.workspace.id === center.workspaceId,
    );
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(auth(teacher.token))
      .expect(200);
    const list = await http.get('/api/v1/workspace/teachers').set(center.as).expect(200);
    return list.body.data.teachers.find(
      (t: { email: string; status: string }) => t.email === teacher.email && t.status === 'ACTIVE',
    ).memberId as string;
  }

  const page = async (slug: string) =>
    (await http.get(`/api/v1/public/centers/${slug}`).expect(200)).body.data as {
      kind: string;
      branches: { id: string; name: string }[];
      teachers: { id: string; name: string }[];
      groups: {
        name: string;
        teacherId: string;
        slots: { weekday: number; startMinute: number }[];
      }[];
    };

  async function slugOf(workspaceId: string) {
    return (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        workspaceId,
      ])
    ).rows[0].slug;
  }

  it('shows open branches, shown teachers and listed groups with their times', async () => {
    const s = await setUp();
    const slug = await slugOf(s.center.workspaceId);
    const listed = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }),
    );
    await http
      .put(`/api/v1/workspace/groups/${listed.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ weekday: 1, startMinute: 1020 }), slot()] })
      .expect(200);
    // Unlisted, and listed without any slot: neither shows.
    const hidden = await newGroup(
      s.center.as,
      group({ teacherUserId: s.b.id, branchId: s.branchId, roomId: s.large, listed: false }),
    );
    await http
      .put(`/api/v1/workspace/groups/${hidden.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ weekday: 2 })] })
      .expect(200);
    await newGroup(
      s.center.as,
      group({ teacherUserId: s.b.id, branchId: s.branchId, roomId: s.large }),
    );

    const c = await page(slug);
    expect(c.kind).toBe('CENTER');
    expect(c.branches.map((b) => b.id)).toEqual([s.branchId]);
    expect(c.teachers).toHaveLength(2);
    expect(c.groups.map((g) => g.name)).toEqual([listed.name]);
    // Saturday first, then Monday.
    expect(c.groups[0].slots.map((x) => x.weekday)).toEqual([6, 1]);
    expect(c.groups[0].teacherId).toBe(c.teachers[0].id);

    // The detail page of a group shows whether it is listed.
    const detail = await http.get(`/api/v1/workspace/groups/${hidden.id}`).set(s.center.as);
    expect(detail.body.data.listed).toBe(false);

    // The teacher route reads the same workspace and says it is a center; the center route
    // does not serve a teacher's workspace.
    const asTeacher = await http.get(`/api/v1/public/teachers/${slug}`).expect(200);
    expect(asTeacher.body.data.kind).toBe('CENTER');
    const teacherWs = await http
      .post('/api/v1/teacher-application')
      .set(auth(s.a.token))
      .send({ workspaceName: 'Physics with Mr. A', slug: `cpage-own-${++counter}` })
      .expect(201);
    await approve(teacherWs.body.data.workspace.id as string);
    await http.get(`/api/v1/public/centers/cpage-own-${counter}`).expect(404);
    await http.get(`/api/v1/public/centers/no-such-center`).expect(404);
  });

  it('follows the center: order, hidden and suspended teachers, archived branches', async () => {
    const s = await setUp();
    const slug = await slugOf(s.center.workspaceId);
    for (const t of [s.a, s.b]) {
      const g = await newGroup(
        s.center.as,
        group({ teacherUserId: t.id, branchId: s.branchId, roomId: s.large }),
      );
      await http
        .put(`/api/v1/workspace/groups/${g.id}/slots`)
        .set(s.center.as)
        .send({ slots: [slot({ startMinute: t === s.a ? 600 : 800 })] })
        .expect(200);
    }
    // Read once, so the answer is cached; every change below must drop it.
    const before = await page(slug);
    expect(before.groups).toHaveLength(2);

    const onPage = await http
      .get('/api/v1/workspace/teachers/on-page')
      .set(s.center.as)
      .expect(200);
    const [first, second] = onPage.body.data as { id: string; hidden: boolean }[];
    await http
      .put('/api/v1/workspace/teachers/on-page')
      .set(s.center.as)
      .send({ order: [second.id, first.id], hidden: [] })
      .expect(200);
    expect((await page(slug)).teachers.map((t) => t.id)).toEqual([second.id, first.id]);

    // A hidden teacher takes their groups off the page.
    await http
      .put('/api/v1/workspace/teachers/on-page')
      .set(s.center.as)
      .send({ order: [second.id, first.id], hidden: [second.id] })
      .expect(200);
    let c = await page(slug);
    expect(c.teachers.map((t) => t.id)).toEqual([first.id]);
    expect(c.groups.every((g) => g.teacherId === first.id)).toBe(true);
    expect(c.groups).toHaveLength(1);

    // Unknown ids are refused; a teacher cannot change the page order.
    await http
      .put('/api/v1/workspace/teachers/on-page')
      .set(s.center.as)
      .send({ order: [s.center.workspaceId], hidden: [] })
      .expect(400);
    await http.get('/api/v1/workspace/teachers/on-page').set(s.a.as).expect(403);

    // A suspended teacher leaves too.
    await http.post(`/api/v1/workspace/teachers/${first.id}/suspend`).set(s.center.as).expect(200);
    c = await page(slug);
    expect(c.teachers).toHaveLength(0);
    expect(c.groups).toHaveLength(0);

    // Bring the hidden one back, then archive the branch: its groups leave with it.
    await http
      .put('/api/v1/workspace/teachers/on-page')
      .set(s.center.as)
      .send({ order: [], hidden: [] })
      .expect(200);
    expect((await page(slug)).groups).toHaveLength(1);
    await http
      .post(`/api/v1/workspace/branches/${s.branchId}/archive`)
      .set(s.center.as)
      .expect(201);
    c = await page(slug);
    expect(c.branches).toHaveLength(0);
    expect(c.groups).toHaveLength(0);
  });
});
