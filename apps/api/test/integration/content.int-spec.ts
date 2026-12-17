import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail } from '@edu/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { runScoped } from '../../src/database/database.service.js';
import { courses } from '../../src/modules/content/infrastructure/content.schema.js';
import { connect, type TestDatabase } from './database-helpers.js';

// Courses, units and lessons over HTTP (M1.1): outline edits, versions, permissions, isolation.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'kitab-el-fizya-2026';
const device = (n: number) => ({
  id: `content-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('content: courses', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
  let appDb: TestDatabase;
  let gradeLevelId: string;
  let subjectId: string;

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
    otp = new Capture<OtpMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(new Capture<MailMessage>())
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    appDb = connect(inject('appDatabaseUrl'));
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
    await Promise.all([owner.pool.end(), appDb.pool.end()]);
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.content@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `User ${n}`,
        identifier,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.sent.findLast((m) => m.destination === identifier)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return {
      email: identifier,
      token: verified.body.data.accessToken as string,
      userId: verified.body.data.user.id as string,
    };
  }

  const as = (token: string, workspaceId?: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (workspaceId) headers['X-Workspace-Id'] = workspaceId;
    return headers;
  };

  /** An approved teacher workspace with a paid plan (admin approval is M0.5's job). */
  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `content-teacher-${next()}` })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('TEST_TEAM', 'فريق', 'Team')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, 1000, 100, 50 from platform_plans where code = 'TEST_TEAM'
      on conflict do nothing`);
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'TEST_TEAM'`,
      [workspaceId],
    );
    await app.get(RedisService).client.flushall();
    return { headers: as(teacher.token, workspaceId), workspaceId, token: teacher.token };
  }

  async function createCourse(headers: Record<string, string>, title = 'Physics, term one') {
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(headers)
      .send({ title, gradeLevelId, subjectId })
      .expect(201);
    return res.body.data as CourseDetail;
  }

  it('builds an outline: units, lessons, a move between units, then deletes', async () => {
    const { headers } = await teacherWorkspace();
    const course = await createCourse(headers);
    expect(course).toMatchObject({ status: 'DRAFT', kind: 'REGULAR', version: 1, units: [] });

    const base = `/api/v1/workspace/courses/${course.id}`;
    await http.post(`${base}/units`).set(headers).send({ title: 'Motion' }).expect(201);
    const twoUnits = (
      await http.post(`${base}/units`).set(headers).send({ title: 'Forces' }).expect(201)
    ).body.data as CourseDetail;
    const [motion, forces] = twoUnits.units;

    for (const title of ['Speed', 'Acceleration']) {
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: motion.id, title })
        .expect(201);
    }
    const built = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: forces.id, title: 'Newton' })
        .expect(201)
    ).body.data as CourseDetail;
    expect(built.units.map((u) => [u.title, u.lessons.map((l) => l.title)])).toEqual([
      ['Motion', ['Speed', 'Acceleration']],
      ['Forces', ['Newton']],
    ]);

    // Forces first; Acceleration moves to it.
    const [speed, acceleration] = built.units[0].lessons;
    const newton = built.units[1].lessons[0];
    const reordered = (
      await http
        .put(`${base}/outline`)
        .set(headers)
        .send({
          units: [
            { id: forces.id, lessonIds: [acceleration.id, newton.id] },
            { id: motion.id, lessonIds: [speed.id] },
          ],
        })
        .expect(200)
    ).body.data as CourseDetail;
    expect(reordered.units.map((u) => [u.title, u.lessons.map((l) => l.title)])).toEqual([
      ['Forces', ['Acceleration', 'Newton']],
      ['Motion', ['Speed']],
    ]);

    // A stale order (missing a lesson) is refused.
    const stale = await http
      .put(`${base}/outline`)
      .set(headers)
      .send({
        units: [
          { id: forces.id, lessonIds: [newton.id] },
          { id: motion.id, lessonIds: [] },
        ],
      })
      .expect(409);
    expect(stale.body.code).toBe('OUTLINE_CHANGED');

    // Deleting a unit deletes its lessons.
    const afterDelete = (
      await http.delete(`/api/v1/workspace/units/${forces.id}`).set(headers).expect(200)
    ).body.data as CourseDetail;
    expect(afterDelete.units.map((u) => u.title)).toEqual(['Motion']);
    expect(afterDelete.lessonCount).toBe(1);

    const list = await http.get('/api/v1/workspace/courses').set(headers).expect(200);
    expect(list.body.data.items[0]).toMatchObject({ id: course.id, unitCount: 1, lessonCount: 1 });

    await http.delete(base).set(headers).expect(204);
    await http.get(base).set(headers).expect(404);
    const empty = await http.get('/api/v1/workspace/courses').set(headers).expect(200);
    expect(empty.body.data.items).toEqual([]);
  });

  it('refuses an edit made from an old version', async () => {
    const { headers } = await teacherWorkspace();
    const course = await createCourse(headers);
    const base = `/api/v1/workspace/courses/${course.id}`;

    const edited = await http
      .patch(base)
      .set(headers)
      .send({ version: 1, title: 'Physics, revision', kind: 'REVISION' })
      .expect(200);
    expect(edited.body.data).toMatchObject({ version: 2, kind: 'REVISION' });

    const late = await http.patch(base).set(headers).send({ version: 1, title: 'Old tab' });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    const unit = (await http.post(`${base}/units`).set(headers).send({ title: 'One' })).body as {
      data: CourseDetail;
    };
    const withLesson = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: unit.data.units[0].id, title: 'First' })
    ).body as { data: CourseDetail };
    const lesson = withLesson.data.units[0].lessons[0];
    await http
      .patch(`/api/v1/workspace/lessons/${lesson.id}`)
      .set(headers)
      .send({ version: 1, description: 'Speed and velocity' })
      .expect(200);
    const lateLesson = await http
      .patch(`/api/v1/workspace/lessons/${lesson.id}`)
      .set(headers)
      .send({ version: 1, title: 'Again' });
    expect(lateLesson.body.code).toBe('VERSION_CONFLICT');
  });

  it('checks the grade and subject against the taxonomy', async () => {
    const { headers } = await teacherWorkspace();
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(headers)
      .send({ title: 'Course', gradeLevelId: subjectId, subjectId: gradeLevelId })
      .expect(400);
    expect(res.body.errors).toEqual([
      { field: 'gradeLevelId', code: 'INVALID' },
      { field: 'subjectId', code: 'INVALID' },
    ]);
  });

  it('keeps each workspace to its own courses', async () => {
    const a = await teacherWorkspace();
    const b = await teacherWorkspace();
    const course = await createCourse(a.headers);

    await http.get(`/api/v1/workspace/courses/${course.id}`).set(b.headers).expect(404);
    await http
      .post(`/api/v1/workspace/courses/${course.id}/units`)
      .set(b.headers)
      .send({ title: 'Intruder' })
      .expect(404);
    const listB = await http.get('/api/v1/workspace/courses').set(b.headers).expect(200);
    expect(listB.body.data.items).toEqual([]);

    // The database refuses it too, whatever the application does (row-level security).
    const readAs = (workspaceId: string) =>
      runScoped(appDb.db, { workspaceId }, (tx) =>
        tx.select().from(courses).where(eq(courses.id, course.id)),
      );
    expect(await readAs(a.workspaceId)).toHaveLength(1);
    expect(await readAs(b.workspaceId)).toHaveLength(0);
  });

  it('needs content permissions', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const course = await createCourse(headers);

    // An assistant who may only view courses.
    const assistant = await signUp('STUDENT');
    await http
      .post('/api/v1/workspace/invitations')
      .set(headers)
      .send({ email: assistant.email, roleIds: [], extraPermissions: ['content.course.view'] })
      .expect(201);
    const invitations = await http.get('/api/v1/me/invitations').set(as(assistant.token));
    const invitation = (invitations.body.data as { id: string }[])[0];
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(as(assistant.token))
      .expect(200);

    const viewer = as(assistant.token, workspaceId);
    await http.get(`/api/v1/workspace/courses/${course.id}`).set(viewer).expect(200);
    const denied = await http
      .post(`/api/v1/workspace/courses/${course.id}/units`)
      .set(viewer)
      .send({ title: 'Not allowed' })
      .expect(403);
    expect(denied.body).toMatchObject({
      code: 'PERMISSION_DENIED',
      missing: ['content.course.edit'],
    });
    await http.delete(`/api/v1/workspace/courses/${course.id}`).set(viewer).expect(403);
  });
});
