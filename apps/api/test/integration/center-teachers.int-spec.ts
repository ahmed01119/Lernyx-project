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

// A center's teachers and roles (M5.2, D97): center presets, teacher invitations and their
// own limit, suspension, and courses linked to teachers (R3).

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `cteach-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('center teachers', () => {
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
    const email = `cteach-${n}@example.com`;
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
        slug: `cteach-nour-${counter}`,
        phone: '01012345678',
        governorate: 'GIZA',
      })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await approve(workspaceId);
    return { user, workspaceId, as: auth(user.token, workspaceId) };
  }

  /** Invites `teacher` to the center and accepts; returns their member id. */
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

  async function course(as: ReturnType<typeof auth>, title: string) {
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(as)
      .send({ title, gradeLevelId, subjectId })
      .expect(201);
    return res.body.data as { id: string; version: number; teachers: { userId: string }[] };
  }

  it('gives a center its own roles and keeps teachers apart from staff', async () => {
    const center = await approvedCenter();
    const roles = await http.get('/api/v1/workspace/roles').set(center.as).expect(200);
    expect(roles.body.data.map((r: { presetKey: string }) => r.presetKey).sort()).toEqual([
      'ACCOUNTANT',
      'MANAGER',
      'RECEPTION',
      'TEACHER',
    ]);

    // Subjects and grades must be real ones.
    const bad = await http
      .post('/api/v1/workspace/teachers')
      .set(center.as)
      .send({ email: 'x@example.com', subjectIds: [gradeLevelId], gradeLevelIds: [] })
      .expect(400);
    expect(bad.body.errors).toEqual([{ field: 'subjectIds', code: 'INVALID' }]);

    const teacher = await signUp('TEACHER');
    const memberId = await joinAsTeacher(center, teacher);
    const teacherAs = auth(teacher.token, center.workspaceId);

    const access = await http.get('/api/v1/workspace').set(teacherAs).expect(200);
    expect(access.body.data.isTeacher).toBe(true);
    expect(access.body.data.permissions).toContain('centers.attendance.mark');
    const mine = await http.get('/api/v1/me/workspaces').set(auth(teacher.token)).expect(200);
    expect(mine.body.data).toEqual([
      expect.objectContaining({ id: center.workspaceId, isTeacher: true, isOwner: false }),
    ]);

    // A teacher holds a teacher place, not a staff one.
    const seats = await http.get('/api/v1/workspace/members/seats').set(center.as).expect(200);
    expect(seats.body.data).toEqual({ used: 0, pending: 0, limit: 3 });
    const list = await http.get('/api/v1/workspace/teachers').set(center.as).expect(200);
    expect(list.body.data.usage).toEqual({ used: 1, limit: 5 });
    expect(list.body.data.teachers[0]).toMatchObject({
      memberId,
      status: 'ACTIVE',
      subjectIds: [subjectId],
      gradeLevelIds: [gradeLevelId],
    });
    const billing = await http.get('/api/v1/workspace/billing').set(center.as).expect(200);
    expect(billing.body.data.usage.teachers).toMatchObject({ used: 1, limit: 5 });
    expect(billing.body.data.usage.assistants).toMatchObject({ used: 0 });

    // Open invitations hold places too: 4 more fill the trial's 5.
    for (let i = 0; i < 4; i++) {
      await http
        .post('/api/v1/workspace/teachers')
        .set(center.as)
        .send({
          email: `cteach-wait-${counter}-${i}@example.com`,
          subjectIds: [],
          gradeLevelIds: [],
        })
        .expect(201);
    }
    const full = await http
      .post('/api/v1/workspace/teachers')
      .set(center.as)
      .send({ email: `cteach-over-${counter}@example.com`, subjectIds: [], gradeLevelIds: [] })
      .expect(403);
    expect(full.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      resource: 'teachers',
      used: 5,
      limit: 5,
    });
    const invited = (
      await http.get('/api/v1/workspace/teachers').set(center.as).expect(200)
    ).body.data.teachers.filter((t: { status: string }) => t.status === 'INVITED');
    expect(invited).toHaveLength(4);
    await http
      .post(`/api/v1/workspace/teachers/invitations/${invited[0].invitationId}/revoke`)
      .set(center.as)
      .expect(204);

    // A teacher's own workspace has no teachers (centers only).
    const solo = await signUp('TEACHER');
    const app1 = await http
      .post('/api/v1/teacher-application')
      .set(auth(solo.token))
      .send({ workspaceName: `Solo ${counter}`, slug: `cteach-solo-${counter}` })
      .expect(201);
    await approve(app1.body.data.workspace.id);
    const refused = await http
      .get('/api/v1/workspace/teachers')
      .set(auth(solo.token, app1.body.data.workspace.id))
      .expect(403);
    expect(refused.body.code).toBe('CENTER_ONLY');
  });

  it('lets a teacher work on their own courses only', async () => {
    const center = await approvedCenter();
    const teacher = await signUp('TEACHER');
    await joinAsTeacher(center, teacher);
    const teacherAs = auth(teacher.token, center.workspaceId);
    const teacherId = (
      await owner.pool.query<{ id: string }>(`select id from users where email = $1`, [
        teacher.email,
      ])
    ).rows[0].id;

    const mine = await course(center.as, 'Physics with the teacher');
    const other = await course(center.as, 'Chemistry, another teacher');

    // Only active teachers of the center can be linked.
    const stranger = await signUp();
    const strangerId = (
      await owner.pool.query<{ id: string }>(`select id from users where email = $1`, [
        stranger.email,
      ])
    ).rows[0].id;
    await http
      .put(`/api/v1/workspace/courses/${mine.id}/teachers`)
      .set(center.as)
      .send({ teacherUserIds: [strangerId] })
      .expect(400);
    const linked = await http
      .put(`/api/v1/workspace/courses/${mine.id}/teachers`)
      .set(center.as)
      .send({ teacherUserIds: [teacherId] })
      .expect(200);
    expect(linked.body.data.teachers).toEqual([
      { userId: teacherId, fullName: expect.any(String) },
    ]);

    const list = await http.get('/api/v1/workspace/courses').set(teacherAs).expect(200);
    expect(list.body.data.items.map((c: { id: string }) => c.id)).toEqual([mine.id]);
    await http.get(`/api/v1/workspace/courses/${other.id}`).set(teacherAs).expect(404);
    await http
      .patch(`/api/v1/workspace/courses/${other.id}`)
      .set(teacherAs)
      .send({ version: other.version, title: 'Taken over' })
      .expect(404);
    await http
      .post(`/api/v1/workspace/courses/${other.id}/units`)
      .set(teacherAs)
      .send({ title: 'Unit' })
      .expect(404);
    await http
      .patch(`/api/v1/workspace/courses/${mine.id}`)
      .set(teacherAs)
      .send({ version: mine.version, title: 'Physics, revised' })
      .expect(200);
    // A teacher cannot hand themselves another course.
    await http
      .put(`/api/v1/workspace/courses/${other.id}/teachers`)
      .set(teacherAs)
      .send({ teacherUserIds: [teacherId] })
      .expect(403);

    // What a teacher makes is theirs to teach, and the center's to keep.
    const made = await course(teacherAs, 'Made by the teacher');
    expect(made.teachers.map((t) => t.userId)).toEqual([teacherId]);
    const teachers = await http.get('/api/v1/workspace/teachers').set(center.as).expect(200);
    const detail = await http
      .get(`/api/v1/workspace/teachers/${teachers.body.data.teachers[0].memberId}`)
      .set(center.as)
      .expect(200);
    expect(detail.body.data.courses.map((c: { id: string }) => c.id).sort()).toEqual(
      [mine.id, made.id].sort(),
    );

    // Another center sees none of it, even with the same teacher.
    const second = await approvedCenter();
    await joinAsTeacher(second, teacher);
    const elsewhere = auth(teacher.token, second.workspaceId);
    await http.get(`/api/v1/workspace/courses/${mine.id}`).set(elsewhere).expect(404);
    const empty = await http.get('/api/v1/workspace/courses').set(elsewhere).expect(200);
    expect(empty.body.data.items).toEqual([]);
  });

  it('gives each teacher their own bank questions, and the center all of them (M9.1)', async () => {
    const center = await approvedCenter();
    const [one, two] = [await signUp('TEACHER'), await signUp('TEACHER')];
    await joinAsTeacher(center, one);
    await joinAsTeacher(center, two);
    const oneAs = auth(one.token, center.workspaceId);
    const twoAs = auth(two.token, center.workspaceId);
    const question = {
      kind: 'ESSAY',
      body: 'Explain inertia.',
      points: 3,
      gradeLevelId,
      subjectId,
      topic: 'Motion',
    };
    const { id } = (
      await http.post('/api/v1/workspace/questions').set(oneAs).send(question).expect(201)
    ).body.data as { id: string };
    const page = async (as: ReturnType<typeof auth>) =>
      (await http.get('/api/v1/workspace/questions').set(as).expect(200)).body.data as {
        total: number;
        topics: string[];
      };
    expect(await page(oneAs)).toMatchObject({ total: 1, topics: ['Motion'] });
    expect(await page(center.as)).toMatchObject({ total: 1, topics: ['Motion'] });
    expect(await page(twoAs)).toMatchObject({ total: 0, topics: [] });
    await http.put(`/api/v1/workspace/questions/${id}`).set(twoAs).send(question).expect(404);
    await http.delete(`/api/v1/workspace/questions/${id}`).set(twoAs).expect(404);
    await http.put(`/api/v1/workspace/questions/${id}`).set(center.as).send(question).expect(200);
  });

  it('suspends a teacher and brings them back', async () => {
    const center = await approvedCenter();
    const teacher = await signUp('TEACHER');
    const memberId = await joinAsTeacher(center, teacher);
    const teacherAs = auth(teacher.token, center.workspaceId);
    const taught = await course(teacherAs, 'Kept by the center');

    await http.get('/api/v1/workspace').set(teacherAs).expect(200);

    const suspended = await http
      .post(`/api/v1/workspace/teachers/${memberId}/suspend`)
      .set(center.as)
      .expect(200);
    expect(suspended.body.data).toMatchObject({ status: 'SUSPENDED', courseCount: 1 });
    expect(suspended.body.data.suspendedAt).toEqual(expect.any(String));
    await http.get('/api/v1/workspace').set(teacherAs).expect(404);
    const usage = await http.get('/api/v1/workspace/teachers').set(center.as).expect(200);
    expect(usage.body.data.usage.used).toBe(0);
    // The course stays the center's, with its teacher.
    const kept = await http
      .get(`/api/v1/workspace/courses/${taught.id}`)
      .set(center.as)
      .expect(200);
    expect(kept.body.data.teachers).toHaveLength(1);

    // A suspended teacher comes back from the teachers page, not by a new invitation.
    const again = await http
      .post('/api/v1/workspace/teachers')
      .set(center.as)
      .send({ email: teacher.email, subjectIds: [], gradeLevelIds: [] })
      .expect(409);
    expect(again.body.code).toBe('ALREADY_MEMBER');
    await http.post(`/api/v1/workspace/teachers/${memberId}/suspend`).set(center.as).expect(404);

    const back = await http
      .post(`/api/v1/workspace/teachers/${memberId}/restore`)
      .set(center.as)
      .expect(200);
    expect(back.body.data.status).toBe('ACTIVE');
    const access = await http.get('/api/v1/workspace').set(teacherAs).expect(200);
    expect(access.body.data.isTeacher).toBe(true);
    await http.post(`/api/v1/workspace/teachers/${memberId}/restore`).set(center.as).expect(409);

    // The profile changes; the audit log keeps what happened.
    await http
      .patch(`/api/v1/workspace/teachers/${memberId}`)
      .set(center.as)
      .send({ subjectIds: [], gradeLevelIds: [gradeLevelId] })
      .expect(200);
    const actions = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where workspace_id = $1 and action like 'centers.teacher.%' order by occurred_at`,
      [center.workspaceId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      'centers.teacher.invite',
      'centers.teacher.join',
      'centers.teacher.suspend',
      'centers.teacher.restore',
      'centers.teacher.update',
    ]);
  });
});
