import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, PublicCourse, PublicTeacher } from '@edu/shared';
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
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-pub-'));

// Public teacher and course pages over HTTP (M1.4b): only live content, cache, no private data.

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
  id: `pub-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('public pages', () => {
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
      MEDIA_STORAGE_DIR: mediaDir,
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
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.pub@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `pub-teacher-${next()}` })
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

  const api = '/api/v1/workspace';

  /** Adds a unit with the given lessons; returns the course after it. */
  async function addUnit(
    headers: Record<string, string>,
    courseId: string,
    title: string,
    lessonTitles: string[],
  ) {
    let detail = (
      await http.post(`${api}/courses/${courseId}/units`).set(headers).send({ title }).expect(201)
    ).body.data as CourseDetail;
    const unitId = detail.units.at(-1)!.id;
    for (const lesson of lessonTitles) {
      detail = (
        await http
          .post(`${api}/courses/${courseId}/lessons`)
          .set(headers)
          .send({ unitId, title: lesson })
          .expect(201)
      ).body.data as CourseDetail;
    }
    return detail;
  }

  const lessonByTitle = (course: CourseDetail, title: string) =>
    course.units.flatMap((u) => u.lessons).find((l) => l.title === title)!;

  async function release(
    headers: Record<string, string>,
    lessonId: string,
    version: number,
    body: object,
  ) {
    await http
      .put(`${api}/lessons/${lessonId}/release`)
      .set(headers)
      .send({ version, ...body })
      .expect(200);
  }

  it('shows only live courses and released lessons, to anyone, with no private data', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const slug = (
      await owner.pool.query(`select slug from workspaces where id = $1`, [workspaceId])
    ).rows[0].slug as string;
    await http
      .put(`${api}/public-page`)
      .set(headers)
      .send({
        version: 1,
        headline: 'Physics teacher',
        bio: 'Ten years.',
        whatsapp: '01012345678',
        links: { facebook: 'facebook.com/mr.hany', youtube: '', tiktok: '', telegram: '' },
      })
      .expect(200);

    // Live course: one free lesson, one hidden, one released later; a unit with only a hidden lesson.
    const live = await createCourse(headers, 'Live course');
    await addUnit(headers, live.id, 'Motion', ['Speed', 'Secret', 'Later']);
    let built = await addUnit(headers, live.id, 'Hidden unit', ['Draft lesson']);
    const speed = lessonByTitle(built, 'Speed');
    await release(headers, speed.id, speed.version, {
      visibility: 'WITH_COURSE',
      isFreePreview: true,
    });
    const secret = lessonByTitle(built, 'Secret');
    await release(headers, secret.id, secret.version, {
      visibility: 'HIDDEN',
      isFreePreview: false,
    });
    const later = lessonByTitle(built, 'Later');
    await release(headers, later.id, later.version, {
      visibility: 'SCHEDULED',
      releaseAt: new Date(Date.now() + 86_400_000).toISOString(),
      isFreePreview: false,
    });
    const draftLesson = lessonByTitle(built, 'Draft lesson');
    await release(headers, draftLesson.id, draftLesson.version, {
      visibility: 'HIDDEN',
      isFreePreview: false,
    });
    built = (await http.get(`${api}/courses/${live.id}`).set(headers).expect(200)).body
      .data as CourseDetail;
    await http
      .post(`${api}/courses/${live.id}/publish`)
      .set(headers)
      .send({ version: built.version })
      .expect(200);

    // A draft and a scheduled course stay out.
    const draft = await createCourse(headers, 'Draft course');
    await addUnit(headers, draft.id, 'Unit', ['Lesson']);
    const soon = await createCourse(headers, 'Soon course');
    const soonBuilt = await addUnit(headers, soon.id, 'Unit', ['Lesson']);
    await http
      .post(`${api}/courses/${soon.id}/publish`)
      .set(headers)
      .send({
        version: soonBuilt.version,
        publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .expect(200);

    const page = (await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(page).toMatchObject({
      slug,
      name: 'Physics with Mr. Hany',
      headline: 'Physics teacher',
      bio: 'Ten years.',
      whatsapp: '+201012345678',
      links: { facebook: 'https://facebook.com/mr.hany' },
    });
    expect(page.courses.map((c) => c.title)).toEqual(['Live course']);
    expect(page.courses[0]).toMatchObject({ lessonCount: 1, freeLessonCount: 1, unitCount: 2 });
    expect(page.subjects).toHaveLength(1);
    expect(page.subjects[0].en).toBeTruthy();
    const text = JSON.stringify(page);
    expect(text).not.toContain('@example.com');
    expect(text).not.toContain('Secret');

    const course = (
      await http.get(`/api/v1/public/teachers/${slug}/courses/${live.id}`).expect(200)
    ).body.data as PublicCourse;
    expect(
      course.units.map((u) => [u.title, u.lessons.map((l) => [l.title, l.isFreePreview])]),
    ).toEqual([['Motion', [['Speed', true]]]]);
    expect(course.teacher).toMatchObject({ slug, whatsapp: '+201012345678' });
    expect(course.unitCount).toBe(1);

    await http.get(`/api/v1/public/teachers/${slug}/courses/${draft.id}`).expect(404);
    await http.get(`/api/v1/public/teachers/${slug}/courses/${soon.id}`).expect(404);
    await http.get(`/api/v1/public/teachers/${slug.toUpperCase()}`).expect(200);
    await http.get('/api/v1/public/teachers/no-such-teacher-here').expect(404);
    await http.get('/api/v1/public/teachers/bad%20slug').expect(400);
  });

  it('drops the cached page when the teacher changes something, and hides suspended teachers', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const slug = (
      await owner.pool.query(`select slug from workspaces where id = $1`, [workspaceId])
    ).rows[0].slug as string;
    const first = (await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(first.courses).toEqual([]);
    expect(await app.get(RedisService).client.keys(`pub:${workspaceId}:*`)).toHaveLength(1);

    const course = await createCourse(headers, 'Fresh course');
    const built = await addUnit(headers, course.id, 'Unit', ['Lesson']);
    await http
      .post(`${api}/courses/${course.id}/publish`)
      .set(headers)
      .send({ version: built.version })
      .expect(200);
    const after = (await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(after.courses.map((c) => c.title)).toEqual(['Fresh course']);

    // Renaming shows at once too.
    await http
      .patch(`${api}/courses/${course.id}`)
      .set(headers)
      .send({
        version: (await http.get(`${api}/courses/${course.id}`).set(headers)).body.data.version,
        title: 'Renamed course',
      })
      .expect(200);
    const renamed = (await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(renamed.courses[0].title).toBe('Renamed course');

    await owner.pool.query(`update workspaces set status = 'SUSPENDED' where id = $1`, [
      workspaceId,
    ]);
    await http.get(`/api/v1/public/teachers/${slug}`).expect(404);
  });
});
