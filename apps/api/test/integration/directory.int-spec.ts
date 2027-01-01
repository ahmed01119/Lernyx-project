import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, ExplorePage, TeacherDirectory } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';

// The students' teacher directory (D102): listed teachers with something to show, the student's
// own first, the student's grade applied first, filters and name search, and the listing switch.

const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const next = () => ++counter;
const device = (n: number) => ({
  id: `dir-device-${n}-${'d'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});
// Other test files share the database: every name here carries this run's word.
const RUN = `Dirtest${Date.now() % 100_000}`;

describe('teacher directory', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const otp: OtpMessage[] = [];
  let owner: TestDatabase;
  let grades: string[];
  let physics: string;
  let chemistry: string;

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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => (otp.push(m), Promise.resolve()) })
      .overrideProvider(MAIL_SENDER)
      .useValue({ send: () => Promise.resolve() })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    grades = (
      await owner.pool.query<{ id: string }>(
        `select id from grade_levels where is_active order by sort_order limit 2`,
      )
    ).rows.map((r) => r.id);
    const subject = async (code: string) =>
      (await owner.pool.query<{ id: string }>(`select id from subjects where code = $1`, [code]))
        .rows[0].id;
    physics = await subject('PHYSICS');
    chemistry = await subject('CHEMISTRY');
  });

  afterAll(async () => {
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  const as = (token: string, workspaceId?: string) => ({
    Authorization: `Bearer ${token}`,
    ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {}),
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.dir@example.com`;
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
    const code = otp.findLast((m) => m.destination === identifier)!.code;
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

  /** An active teacher workspace on a paid plan, with one live course when a grade is given. */
  async function teacher(name: string, course?: { gradeLevelId: string; subjectId: string }) {
    const user = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(user.token))
      .send({ workspaceName: name, slug: `dir-teacher-${next()}` })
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
    const headers = as(user.token, workspaceId);
    let courseId: string | null = null;
    if (course) {
      const api = '/api/v1/workspace';
      const made = (
        await http
          .post(`${api}/courses`)
          .set(headers)
          .send({ title: `${name} course`, ...course })
          .expect(201)
      ).body.data as CourseDetail;
      courseId = made.id;
      const unit = (
        await http
          .post(`${api}/courses/${made.id}/units`)
          .set(headers)
          .send({ title: 'Unit one' })
          .expect(201)
      ).body.data as CourseDetail;
      await http
        .post(`${api}/courses/${made.id}/lessons`)
        .set(headers)
        .send({ unitId: unit.units[0].id, title: 'Lesson one' })
        .expect(201);
      const built = (await http.get(`${api}/courses/${made.id}`).set(headers).expect(200)).body
        .data as CourseDetail;
      await http
        .post(`${api}/courses/${made.id}/publish`)
        .set(headers)
        .send({ version: built.version })
        .expect(200);
    }
    return { headers, workspaceId, courseId };
  }

  async function directory(token: string, query: Record<string, string> = {}) {
    return (
      await http
        .get('/api/v1/learn/teachers')
        .query({ q: RUN, ...query })
        .set(as(token))
        .expect(200)
    ).body.data as TeacherDirectory;
  }

  it('lists teachers with something to show, own first, in the student grade first', async () => {
    const [first, second] = grades;
    const ahmed = await teacher(`أحمد ${RUN}`, { gradeLevelId: first, subjectId: physics });
    await teacher(`Basma ${RUN}`, { gradeLevelId: first, subjectId: chemistry });
    await teacher(`Omar ${RUN}`, { gradeLevelId: second, subjectId: physics });
    // Nothing live: not listed.
    await teacher(`Empty ${RUN}`);

    const student = await signUp('STUDENT');
    await owner.pool.query(`update student_profiles set grade_level_id = $1 where user_id = $2`, [
      first,
      student.userId,
    ]);
    await http
      .post('/api/v1/workspace/access')
      .set(ahmed.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: ahmed.courseId },
        endsOn: null,
      })
      .expect(201);

    // The student's grade applies first; their own teacher comes first.
    const mine = await directory(student.token);
    expect(mine.items.map((e) => [e.name, e.mine])).toEqual([
      [`أحمد ${RUN}`, true],
      [`Basma ${RUN}`, false],
    ]);
    expect(mine).toMatchObject({ total: 2, nextCursor: null });
    expect(mine.grade).toBeTruthy();
    expect(mine.items[0]).toMatchObject({
      kind: 'TEACHER',
      teacherId: null,
      courseCount: 1,
      bookCount: 0,
      rating: null,
    });
    expect(JSON.stringify(mine)).not.toContain('@example.com');

    // An empty grade is every grade; the subject and the name narrow it.
    const all = await directory(student.token, { grade: '' });
    expect(all.items.map((e) => e.name).sort()).toEqual(
      [`Basma ${RUN}`, `Omar ${RUN}`, `أحمد ${RUN}`].sort(),
    );
    expect(all.grade).toBeNull();
    const physicsName = all.items.find((e) => e.name.startsWith('Omar'))!.subjects[0].ar;
    const onlyPhysics = await directory(student.token, { grade: '', subject: physicsName });
    expect(onlyPhysics.items.map((e) => e.name)).toEqual([`أحمد ${RUN}`, `Omar ${RUN}`]);
    // Hamza and the other ways Arabic is typed still match.
    const byName = (
      await http
        .get('/api/v1/learn/teachers')
        .query({ q: `احمد ${RUN}`, grade: '' })
        .set(as(student.token))
        .expect(200)
    ).body.data as TeacherDirectory;
    expect(byName.items.map((e) => e.name)).toEqual([`أحمد ${RUN}`]);

    await http
      .get('/api/v1/learn/teachers')
      .query({ cursor: 'x' })
      .set(as(student.token))
      .expect(400);
    await http.get('/api/v1/learn/teachers').expect(401);
  });

  it('leaves out a teacher who turned the listing off, at once', async () => {
    const hidden = await teacher(`Hidden ${RUN}`, { gradeLevelId: grades[0], subjectId: physics });
    const student = await signUp('STUDENT');
    expect(
      (await directory(student.token, { grade: '', q: `Hidden ${RUN}` })).items.map((e) => e.name),
    ).toEqual([`Hidden ${RUN}`]);

    const page = (await http.get('/api/v1/workspace/public-page').set(hidden.headers).expect(200))
      .body.data as { version: number; inDirectory: boolean };
    expect(page.inDirectory).toBe(true);
    const saved = await http
      .put('/api/v1/workspace/public-page')
      .set(hidden.headers)
      .send({
        version: page.version,
        headline: '',
        bio: '',
        whatsapp: '',
        links: { facebook: '', youtube: '', tiktok: '', telegram: '' },
        inDirectory: false,
      })
      .expect(200);
    expect(saved.body.data.inDirectory).toBe(false);
    // The built directory was cached; the switch drops it.
    expect((await directory(student.token, { grade: '', q: `Hidden ${RUN}` })).items).toEqual([]);
  });

  const explore = async (query: Record<string, string> = {}) =>
    (
      await http
        .get('/api/v1/public/explore')
        .query({ q: RUN, ...query })
        .expect(200)
    ).body.data as ExplorePage;

  it('lets anyone find courses, books and teachers without signing in', async () => {
    const tag = `Xpl${next()}`;
    const hoda = await teacher(`هدى ${tag} ${RUN}`, {
      gradeLevelId: grades[0],
      subjectId: physics,
    });
    const sami = await teacher(`Sami ${tag} ${RUN}`, {
      gradeLevelId: grades[1],
      subjectId: chemistry,
    });
    const api = '/api/v1/workspace';
    await http
      .put(`${api}/courses/${sami.courseId}/price`)
      .set(sami.headers)
      .send({ pricePiasters: 20000, access: { kind: 'FOREVER' } })
      .expect(200);
    await owner.pool.query(
      `with file as (
         insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
         select id, 'DOCUMENT', 'READY', 'local', 'x', 'notes.pdf', 'application/pdf', 1, owner_user_id
         from workspaces where id = $1 returning id, created_by_user_id)
       insert into books (workspace_id, title, grade_level_id, subject_id, status, published_at, file_asset_id, created_by_user_id)
       select $1, $2, $3, $4, 'PUBLISHED', now(), id, created_by_user_id from file`,
      [hoda.workspaceId, `Notes ${tag} ${RUN}`, grades[0], physics],
    );
    await app.get(RedisService).client.flushall();

    const found = await explore({ q: tag });
    expect(found.total).toEqual({ COURSE: 2, BOOK: 1, TEACHER: 2 });
    expect(found.courses).toHaveLength(2);
    // Only the kind asked for comes along.
    expect([found.books, found.teachers]).toEqual([[], []]);
    expect(found.courses[0]).toMatchObject({ teacher: { kind: 'TEACHER' }, rating: null });
    expect(JSON.stringify(found)).not.toMatch(/workspaceId|@example\.com/);

    // Words in any order, over the title, the teacher and the subject.
    const words = await explore({ q: `${tag} هدي` });
    expect(words.courses.map((c) => c.id)).toEqual([hoda.courseId]);
    const cheap = await explore({ q: tag, sort: 'PRICE' });
    expect(cheap.courses.map((c) => c.id)).toEqual([sami.courseId, hoda.courseId]);
    const subject = found.courses.find((c) => c.id === sami.courseId)!.subject.ar;
    const filtered = await explore({ q: tag, subject, kind: 'TEACHER' });
    expect(filtered.teachers.map((t) => t.name)).toEqual([`Sami ${tag} ${RUN}`]);
    expect(filtered.teachers[0]).not.toHaveProperty('mine');
    expect((await explore({ q: tag, free: 'true' })).total).toEqual({
      COURSE: 0,
      BOOK: 0,
      TEACHER: 2,
    });
    expect((await explore({ q: tag, kind: 'BOOK' })).books[0]).toMatchObject({
      title: `Notes ${tag} ${RUN}`,
      teacher: { name: `هدى ${tag} ${RUN}` },
    });
    await http.get('/api/v1/public/explore').query({ kind: 'X' }).expect(400);
    await http.get('/api/v1/public/explore').query({ cursor: '-1' }).expect(400);

    // The owner's switch hides the page, the courses and the books at once.
    await owner.pool.query(
      `insert into workspace_profiles (workspace_id) values ($1) on conflict do nothing`,
      [hoda.workspaceId],
    );
    const page = (await http.get(`${api}/public-page`).set(hoda.headers).expect(200)).body.data as {
      version: number;
    };
    await http
      .put(`${api}/public-page`)
      .set(hoda.headers)
      .send({
        version: page.version,
        headline: '',
        bio: '',
        whatsapp: '',
        links: { facebook: '', youtube: '', tiktok: '', telegram: '' },
        inDirectory: false,
      })
      .expect(200);
    expect((await explore({ q: tag })).total).toEqual({ COURSE: 1, BOOK: 0, TEACHER: 1 });
  });

  it('shows the last list while an old one is rebuilt', async () => {
    const tag = `Old${next()}`;
    const t = await teacher(`${tag} ${RUN}`, { gradeLevelId: grades[0], subjectId: physics });
    expect((await explore({ q: tag })).total.COURSE).toBe(1);
    const redis = app.get(RedisService).client;
    const [key] = (await redis.keys('*pub:dir:*')).filter((k) => /pub:dir:\d+$/.test(k));
    const kept = JSON.parse((await redis.get('pub:dir:' + key.split(':').at(-1)))!) as {
      builtAt: number;
    };
    await redis.set(
      'pub:dir:' + key.split(':').at(-1),
      JSON.stringify({ ...kept, builtAt: Date.now() - 301_000 }),
      'EX',
      100,
    );
    await owner.pool.query(`update courses set title = $2 where id = $1`, [
      t.courseId,
      `Renamed ${tag}`,
    ]);
    await redis.incr(`pub:gen:${t.workspaceId}`);
    expect((await explore({ q: `Renamed ${tag}` })).total.COURSE).toBe(0);
    await expect
      .poll(async () => (await explore({ q: `Renamed ${tag}` })).total.COURSE, { timeout: 5000 })
      .toBe(1);
  });
});
