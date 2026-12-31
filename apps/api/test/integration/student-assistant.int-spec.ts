import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ASSISTANT_CONSENT_VERSION,
  ASSISTANT_LIMITS,
  type ChildAssistant,
  type CourseDetail,
  type LessonText,
} from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { ENV } from '../../src/config/config.module.js';
import type { Env } from '../../src/config/env.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';

// What comes before the student's assistant (M10.4a, D122): a parent's leave, the owner's
// switches, and the text a lesson is explained from.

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
  id: `assistant-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});
const YES = { on: true, guardian: true, age: true, version: ASSISTANT_CONSENT_VERSION };
const api = '/api/v1/workspace';

describe("the student's assistant: consent, switches and lesson texts", () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
  let env: Env;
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
      AI_MODE: 'sample',
      AI_STUDENT_ASSISTANT: 'on',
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
    env = app.get<Env>(ENV);
    owner = connect(inject('ownerDatabaseUrl'));
    subjectId = (
      await owner.pool.query<{ id: string }>(`select id from subjects where code = 'PHYSICS'`)
    ).rows[0].id;
  });

  afterAll(async () => {
    delete process.env.AI_STUDENT_ASSISTANT;
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    env.AI_STUDENT_ASSISTANT = 'on';
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT') {
    const n = next();
    const identifier = `user${n}.assistant@example.com`;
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

  const grade = async (system: string, stage: string) =>
    (
      await owner.pool.query<{ id: string }>(
        `select g.id from grade_levels g join education_stages s on s.id = g.stage_id
         join education_systems y on y.id = s.system_id
         where y.code = $1 and s.code = $2 order by g.sort_order limit 1`,
        [system, stage],
      )
    ).rows[0].id;

  const setGrade = async (userId: string, system: string, stage: string) =>
    owner.pool.query(`update student_profiles set grade_level_id = $2 where user_id = $1`, [
      userId,
      await grade(system, stage),
    ]);

  async function student() {
    const s = await signUp('STUDENT');
    await setGrade(s.userId, 'GENERAL', 'SECONDARY');
    return s;
  }

  async function link(studentToken: string, parentToken: string) {
    const { code } = (
      await http.post('/api/v1/family/parents/code').set(as(studentToken)).send({}).expect(201)
    ).body.data as { code: string };
    await http.post('/api/v1/family/children').set(as(parentToken)).send({ code }).expect(201);
  }

  const read = async (parentToken: string, studentId: string) =>
    (
      await http
        .get(`/api/v1/family/children/${studentId}/assistant`)
        .set(as(parentToken))
        .expect(200)
    ).body.data as ChildAssistant;

  const put = (parentToken: string, studentId: string, body: object) =>
    http.put(`/api/v1/family/children/${studentId}/assistant`).set(as(parentToken)).send(body);

  const audited = async (action: string, entityId: string) =>
    (
      await owner.pool.query(`select 1 from audit_logs where action = $1 and entity_id = $2`, [
        action,
        entityId,
      ])
    ).rowCount;

  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `assistant-teacher-${next()}` })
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
       select $1, v.id, now() - interval '1 minute', now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'TEST_TEAM'`,
      [workspaceId],
    );
    await app.get(RedisService).client.flushall();
    return { ...teacher, workspaceId, headers: as(teacher.token, workspaceId) };
  }

  /** A course with a lesson and an exam. */
  async function course(headers: Record<string, string>) {
    const gradeLevelId = await grade('GENERAL', 'SECONDARY');
    const { id } = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics, term one', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const unitId = (
      (await http.post(`${api}/courses/${id}/units`).set(headers).send({ title: 'Motion' })).body
        .data as CourseDetail
    ).units[0].id;
    const add = (title: string, kind: string) =>
      http.post(`${api}/courses/${id}/lessons`).set(headers).send({ unitId, title, kind });
    await add('Speed', 'LESSON').expect(201);
    const built = (await add('Quiz', 'EXAM').expect(201)).body.data as CourseDetail;
    const [lesson, exam] = built.units[0].lessons;
    return { id, lesson, exam };
  }

  /** A member of the team with these permissions only. */
  async function member(headers: Record<string, string>, permissions: string[]) {
    const m = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [headers['X-Workspace-Id'], m.userId, permissions],
    );
    return as(m.token, headers['X-Workspace-Id']);
  }

  it('is off until a linked parent agrees to every part, and any parent ends it', async () => {
    const child = await student();
    const mother = await signUp('PARENT');
    const father = await signUp('PARENT');
    await put(mother.token, child.userId, YES).expect(404);
    await link(child.token, mother.token);
    await link(child.token, father.token);
    expect(await read(mother.token, child.userId)).toEqual({
      available: true,
      gradeFits: true,
      on: false,
      since: null,
      mine: false,
      used: 0,
    });

    for (const part of [{ guardian: false }, { age: false }, { version: 99 }]) {
      await put(mother.token, child.userId, { ...YES, ...part }).expect(400);
    }
    const on = (await put(mother.token, child.userId, YES).expect(200)).body.data as ChildAssistant;
    expect(on).toMatchObject({ on: true, mine: true });
    expect(await read(father.token, child.userId)).toMatchObject({ on: true, mine: false });
    // Agreeing twice changes nothing.
    await put(father.token, child.userId, YES).expect(200);
    expect(await read(mother.token, child.userId)).toMatchObject({ on: true, mine: true });
    expect(await audited('family.assistant.on', child.userId)).toBe(1);

    await put(father.token, child.userId, { on: false }).expect(200);
    expect(await read(mother.token, child.userId)).toMatchObject({ on: false, since: null });
    await put(father.token, child.userId, { on: false }).expect(200);
    expect(await audited('family.assistant.off', child.userId)).toBe(1);
    // Kept, with who ended it.
    const { rows } = await owner.pool.query(
      `select guardian_user_id, ended_by_user_id, words_version from assistant_consents
       where student_user_id = $1`,
      [child.userId],
    );
    expect(rows).toEqual([
      {
        guardian_user_id: mother.userId,
        ended_by_user_id: father.userId,
        words_version: ASSISTANT_CONSENT_VERSION,
      },
    ]);
  });

  it('ends with the link of the parent who gave it, whoever ends the link', async () => {
    const child = await student();
    const mother = await signUp('PARENT');
    const father = await signUp('PARENT');
    await link(child.token, mother.token);
    await link(child.token, father.token);
    await put(mother.token, child.userId, YES).expect(200);
    // Another parent leaving changes nothing.
    await http.delete(`/api/v1/family/children/${child.userId}`).set(as(father.token)).expect(204);
    expect(await read(mother.token, child.userId)).toMatchObject({ on: true });
    await http.delete(`/api/v1/family/parents/${mother.userId}`).set(as(child.token)).expect(204);
    await link(child.token, mother.token);
    expect(await read(mother.token, child.userId)).toMatchObject({ on: false });
  });

  it('is for secondary grades, and not given by a student or to older words', async () => {
    const child = await signUp('STUDENT');
    const parent = await signUp('PARENT');
    const friend = await student();
    await link(child.token, parent.token);
    await link(child.token, friend.token);
    // No grade yet, then a younger one.
    expect((await put(parent.token, child.userId, YES).expect(409)).body.code).toBe(
      'ASSISTANT_GRADE',
    );
    await setGrade(child.userId, 'BRITISH', 'LOWER_SECONDARY');
    expect(await read(parent.token, child.userId)).toMatchObject({ gradeFits: false });
    await put(parent.token, child.userId, YES).expect(409);
    await setGrade(child.userId, 'BRITISH', 'IGCSE');
    expect((await put(friend.token, child.userId, YES).expect(403)).body.code).toBe(
      'ASSISTANT_NOT_PARENT',
    );
    await put(parent.token, child.userId, YES).expect(200);

    // Leave given to other words no longer counts, and is replaced by a new one.
    await owner.pool.query(
      `update assistant_consents set words_version = 0 where student_user_id = $1`,
      [child.userId],
    );
    expect(await read(parent.token, child.userId)).toMatchObject({ on: false });
    await put(parent.token, child.userId, YES).expect(200);
    expect(await read(parent.token, child.userId)).toMatchObject({ on: true });
    await setGrade(child.userId, 'GENERAL', 'PREPARATORY');
    expect(await read(parent.token, child.userId)).toMatchObject({ on: false, gradeFits: false });
  });

  it('does not let a student give leave, in the database either', async () => {
    const child = await student();
    const parent = await signUp('PARENT');
    const db = connect(inject('appDatabaseUrl'));
    const client = await db.pool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.user_id', $1, true)`, [child.userId]);
      await expect(
        client.query(
          `insert into assistant_consents (student_user_id, guardian_user_id, words_version)
           values ($1, $2, 1)`,
          [child.userId, parent.userId],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('rollback');
      client.release();
      await db.pool.end();
    }
  });

  it('is turned on, and stopped for a student, by the owner only', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const helper = await member(headers, ['workspace.settings.view', 'students.view']);
    const state = async () =>
      (await http.get(`${api}/assistant`).set(headers).expect(200)).body.data as object;
    expect(await state()).toEqual({ available: true, enabled: false });
    await http.put(`${api}/assistant`).set(helper).send({ enabled: true }).expect(403);
    await http.put(`${api}/assistant`).set(headers).send({ enabled: true }).expect(204);
    await http.put(`${api}/assistant`).set(headers).send({ enabled: true }).expect(204);
    expect(await state()).toEqual({ available: true, enabled: true });
    expect(await audited('assistant.on', workspaceId)).toBe(1);

    const s = await student();
    const url = `${api}/students/${s.userId}/assistant`;
    await http.get(url).set(headers).expect(404);
    const c = await course(headers);
    await http
      .post(`${api}/access`)
      .set(headers)
      .send({ identifier: s.email, target: { kind: 'COURSE', id: c.id }, endsOn: null })
      .expect(201);
    await http.put(url).set(helper).send({ stopped: true }).expect(403);
    await http.put(url).set(headers).send({ stopped: true }).expect(204);
    await http.put(url).set(headers).send({ stopped: true }).expect(204);
    expect((await http.get(url).set(helper).expect(200)).body.data).toEqual({
      available: true,
      enabled: true,
      stopped: true,
    });
    expect(await audited('assistant.student.stop', s.userId)).toBe(1);
    // Another teacher's switch is their own.
    const other = await teacherWorkspace();
    expect((await http.get(`${api}/assistant`).set(other.headers)).body.data).toMatchObject({
      enabled: false,
    });
    await http.put(url).set(headers).send({ stopped: false }).expect(204);
    expect((await http.get(url).set(headers)).body.data).toMatchObject({ stopped: false });
  });

  it('keeps a text for a lesson, for those who edit the course', async () => {
    const { headers } = await teacherWorkspace();
    const c = await course(headers);
    const url = `${api}/lessons/${c.lesson.id}/assistant-text`;
    const text = async () => (await http.get(url).set(headers).expect(200)).body.data as LessonText;
    expect(await text()).toEqual({
      available: true,
      enabled: false,
      body: '',
      updatedAt: null,
      by: null,
    });
    const save = (body: string, version: number) =>
      http.put(url).set(headers).send({ body, version });
    const { version } = c.lesson;
    await save('x'.repeat(ASSISTANT_LIMITS.text + 1), version).expect(400);
    const saved = await save('  Speed is distance over time.  ', version).expect(200);
    expect(saved.body.data.version).toBe(version + 1);
    expect(JSON.stringify(saved.body)).not.toContain('distance over time');
    expect(await text()).toMatchObject({ body: 'Speed is distance over time.' });
    expect((await text()).by).toMatch(/^User/);
    // Someone else saved meanwhile.
    expect((await save('Old', version).expect(409)).body.code).toBe('VERSION_CONFLICT');

    await http
      .put(`${api}/lessons/${c.exam.id}/assistant-text`)
      .set(headers)
      .send({ body: 'Answers', version: c.exam.version })
      .expect(404);
    await http.get(`${api}/lessons/${c.exam.id}/assistant-text`).set(headers).expect(404);
    const viewer = await member(headers, ['content.course.view']);
    await http.get(url).set(viewer).expect(403);
    const other = await teacherWorkspace();
    await http.get(url).set(other.headers).expect(404);

    await save('', version + 1).expect(200);
    expect(await text()).toMatchObject({ body: '', updatedAt: null });
  });

  it('is offered to nobody until Lernova opens it, and can still be turned off', async () => {
    const { headers } = await teacherWorkspace();
    const c = await course(headers);
    const child = await student();
    const parent = await signUp('PARENT');
    await link(child.token, parent.token);
    await put(parent.token, child.userId, YES).expect(200);
    await http.put(`${api}/assistant`).set(headers).send({ enabled: true }).expect(204);

    env.AI_STUDENT_ASSISTANT = 'off';
    expect(await read(parent.token, child.userId)).toMatchObject({ available: false, on: false });
    await put(parent.token, child.userId, YES).expect(409);
    expect((await http.get(`${api}/assistant`).set(headers)).body.data).toEqual({
      available: false,
      enabled: false,
    });
    await http.put(`${api}/assistant`).set(headers).send({ enabled: true }).expect(409);
    await http
      .put(`${api}/lessons/${c.lesson.id}/assistant-text`)
      .set(headers)
      .send({ body: 'Speed', version: c.lesson.version })
      .expect(409);
    await put(parent.token, child.userId, { on: false }).expect(200);
    env.AI_STUDENT_ASSISTANT = 'on';
    expect(await read(parent.token, child.userId)).toMatchObject({ available: true, on: false });
  });
});
