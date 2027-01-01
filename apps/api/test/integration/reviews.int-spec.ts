import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AdminReview,
  CourseDetail,
  LibraryItem,
  MyRating,
  PublicCourse,
  PublicReviewPage,
  PublicTeacher,
  TeamReview,
  TeamReviewSummary,
} from '@edu/shared';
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
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-reviews-'));

// Course ratings over HTTP (M2.4c): who may rate, what anyone sees, answers, reports, hiding.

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
  id: `review-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('course ratings', () => {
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
    const identifier = `user${n}.review@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `Mona Student${n}`,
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `review-teacher-${next()}` })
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
    return {
      headers: as(teacher.token, workspaceId),
      workspaceId,
      token: teacher.token,
      userId: teacher.userId,
    };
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

  /** A live course with four lessons, one of them hidden. */
  async function liveCourse() {
    const teacher = await teacherWorkspace();
    const { headers, workspaceId } = teacher;
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        workspaceId,
      ])
    ).rows[0].slug;
    const course = await createCourse(headers, 'Physics');
    let detail = (
      await http
        .post(`${api}/courses/${course.id}/units`)
        .set(headers)
        .send({ title: 'Motion' })
        .expect(201)
    ).body.data as CourseDetail;
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      detail = (
        await http
          .post(`${api}/courses/${course.id}/lessons`)
          .set(headers)
          .send({ unitId: detail.units[0].id, title })
          .expect(201)
      ).body.data as CourseDetail;
    }
    const lessons = detail.units[0].lessons.map((l) => l.id);
    await http
      .post(`${api}/courses/${course.id}/publish`)
      .set(headers)
      .send({ version: detail.version })
      .expect(200);
    return { teacher, headers, slug, courseId: course.id, lessons };
  }
  type Live = Awaited<ReturnType<typeof liveCourse>>;

  const finish = (c: Live, userId: string, count: number) =>
    owner.pool.query(
      `insert into lesson_progress (user_id, lesson_id, workspace_id, course_id, percent, completed_at)
       select $1, l.id, l.workspace_id, l.course_id, 100, now() from lessons l where l.id = any($2::uuid[])
       on conflict do nothing`,
      [userId, c.lessons.slice(0, count)],
    );
  const give = async (c: Live, email: string) =>
    (
      await http
        .post(`${api}/access`)
        .set(c.headers)
        .send({ identifier: email, target: { kind: 'COURSE', id: c.courseId }, endsOn: null })
        .expect(201)
    ).body.data.id as string;
  const own = (c: Live) => `/api/v1/learn/t/${c.slug}/courses/${c.courseId}/review`;
  const rate = (c: Live, token: string, stars: number, comment?: string) =>
    http.put(own(c)).set(as(token)).send({ stars, comment });

  /** A student who holds the course and finished three lessons. */
  async function reader(c: Live) {
    const student = await signUp('STUDENT');
    const grantId = await give(c, student.email);
    await finish(c, student.userId, 3);
    return { ...student, grantId };
  }
  const page = async (c: Live) =>
    (await http.get(`/api/v1/public/teachers/${c.slug}/courses/${c.courseId}`).expect(200)).body
      .data as PublicCourse;
  const team = async (c: Live, query = '') =>
    (await http.get(`${api}/reviews${query}`).set(c.headers).expect(200)).body as {
      data: TeamReview[];
      nextCursor: string | null;
    };

  it('lets only students who hold and watched the course rate it, once each', async () => {
    const c = await liveCourse();
    const student = await signUp('STUDENT');
    const mine = async (token = student.token) =>
      (await http.get(own(c)).set(as(token)).expect(200)).body.data as MyRating;

    // Watching free lessons is not enough; neither is holding without watching.
    await finish(c, student.userId, 2);
    await http.get(own(c)).expect(401);
    expect((await rate(c, student.token, 5).expect(403)).body.code).toBe('REVIEW_NOT_ALLOWED');
    const grantId = await give(c, student.email);
    expect(await mine()).toEqual({ held: true, done: 2, needed: 3, review: null });
    await rate(c, student.token, 5).expect(403);

    await finish(c, student.userId, 3);
    await rate(c, student.token, 0).expect(400);
    expect((await rate(c, student.token, 4, ' Clear ').expect(200)).body.data).toMatchObject({
      review: { stars: 4, comment: 'Clear', reply: null, hiddenReason: null },
    });
    await rate(c, student.token, 2).expect(200);
    expect((await team(c)).data).toEqual([
      expect.objectContaining({ stars: 2, comment: null, name: 'Mona S.', version: 2 }),
    ]);
    const library = (await http.get('/api/v1/learn/library').set(as(student.token)).expect(200))
      .body.data as LibraryItem[];
    expect(library[0]).toMatchObject({ id: c.courseId, stars: 2 });

    // Access ended: the rating stays and can still change.
    await owner.pool.query(`update access_grants set ends_on = '2020-01-01' where id = $1`, [
      grantId,
    ]);
    await rate(c, student.token, 3).expect(200);

    // The teacher's team does not rate, even with access and progress.
    await finish(c, c.teacher.userId, 4);
    await rate(c, c.teacher.token, 5).expect(403);
    // A student of another teacher neither.
    const elsewhere = await liveCourse();
    const stranger = await reader(elsewhere);
    await rate(c, stranger.token, 1).expect(403);
    await http
      .put(`/api/v1/learn/t/${c.slug}/courses/${elsewhere.courseId}/review`)
      .set(as(stranger.token))
      .send({ stars: 1 })
      .expect(404);
    expect((await team(elsewhere)).data).toEqual([]);

    await http.delete(own(c)).set(as(student.token)).expect(204);
    expect((await mine()).review).toBeNull();
    await http.delete(own(c)).set(as(student.token)).expect(404);
  });

  it('shows ratings from the fifth on, without full names, and answers under them', async () => {
    const c = await liveCourse();
    const readers = [];
    for (let i = 0; i < 4; i++) readers.push(await reader(c));
    for (const [i, r] of readers.entries()) await rate(c, r.token, 5, `Comment ${i}`).expect(200);
    expect(await page(c)).toMatchObject({ rating: null, reviews: { data: [] } });

    const fifth = await reader(c);
    await rate(c, fifth.token, 3).expect(200);
    const shown = await page(c);
    expect(shown.rating).toEqual({ average: 4.6, count: 5, stars: [0, 0, 1, 0, 4] });
    // Stars alone are counted, not listed.
    expect(shown.reviews.data.map((r) => r.comment)).toEqual([
      'Comment 3',
      'Comment 2',
      'Comment 1',
      'Comment 0',
    ]);
    expect(shown.reviews.data[0].name).toBe('Mona S.');
    expect(JSON.stringify(shown)).not.toMatch(/Student\d/);
    const teacherPage = (await http.get(`/api/v1/public/teachers/${c.slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(teacherPage.courses[0].rating).toMatchObject({ average: 4.6, count: 5 });
    const older = (
      await http
        .get(`/api/v1/public/teachers/${c.slug}/courses/${c.courseId}/reviews`)
        .query({ cursor: shown.reviews.data[1].id })
        .expect(200)
    ).body as PublicReviewPage;
    expect(older.data.map((r) => r.comment)).toEqual(['Comment 1', 'Comment 0']);

    const summary = (await http.get(`${api}/reviews/summary`).set(c.headers).expect(200)).body
      .data as TeamReviewSummary;
    expect(summary).toMatchObject({
      rating: { average: 4.6, count: 5 },
      courses: [{ id: c.courseId, title: 'Physics', average: 4.6, count: 5 }],
    });
    expect((await team(c, '?stars=3')).data).toHaveLength(1);
    expect((await team(c, `?courseId=${c.courseId}&stars=5`)).data).toHaveLength(4);

    // Answering: against the version read, and shown at once.
    const [, latest] = (await team(c)).data;
    const reply = (version: number, text: string) =>
      http.put(`${api}/reviews/${latest.id}/reply`).set(c.headers).send({ version, reply: text });
    const answered = (await reply(latest.version, 'Thank you').expect(200)).body.data as TeamReview;
    expect(answered.reply).toBe('Thank you');
    expect((await reply(latest.version, 'Late').expect(409)).body.code).toBe('VERSION_CONFLICT');
    expect((await page(c)).reviews.data[0].reply).toBe('Thank you');
    await http
      .put(`${api}/reviews/${latest.id}/reply`)
      .set(as(fifth.token, c.teacher.workspaceId))
      .send({ version: answered.version, reply: 'No' })
      .expect(404);
    // Another teacher cannot reach it.
    const other = await teacherWorkspace();
    await http
      .put(`${api}/reviews/${latest.id}/reply`)
      .set(other.headers)
      .send({ version: answered.version, reply: 'No' })
      .expect(404);
  });

  it('hides a reported rating only when the Super Admin decides so', async () => {
    const c = await liveCourse();
    const readers = [];
    for (let i = 0; i < 5; i++) readers.push(await reader(c));
    for (const [i, r] of readers.entries()) await rate(c, r.token, i ? 5 : 1, `Text ${i}`);
    const bad = (await team(c, '?stars=1')).data[0];
    const report = (body: object) =>
      http.post(`${api}/reviews/${bad.id}/report`).set(c.headers).send(body);
    await report({ version: bad.version, reason: 'OTHER' }).expect(400);
    const reported = (await report({ version: bad.version, reason: 'ABUSE' }).expect(200)).body
      .data as TeamReview;
    expect(reported.report).toEqual({ state: 'OPEN', reason: 'ABUSE', note: null });
    // Still shown while it waits, and reported once.
    expect((await page(c)).rating?.count).toBe(5);
    expect(
      (await report({ version: reported.version, reason: 'ABUSE' }).expect(409)).body.code,
    ).toBe('REVIEW_REPORTED');

    const admin = await signUp('STUDENT');
    const { secret } = await createPlatformAdmin(
      appDb.db,
      admin.email,
      'integration-test-data-key-0123456789',
    );
    await http.get('/api/v1/admin/reviews').set(as(c.teacher.token)).expect(404);
    await http
      .post('/api/v1/admin/session/verify')
      .set(as(admin.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    const queue = (await http.get('/api/v1/admin/reviews').set(as(admin.token)).expect(200)).body
      .data as AdminReview[];
    const item = queue.find((r) => r.id === bad.id)!;
    expect(item).toMatchObject({ comment: 'Text 0', workspace: { slug: c.slug } });
    expect(item.fullName).toMatch(/^Mona Student\d+$/);
    const decide = (body: object) =>
      http.post(`/api/v1/admin/reviews/${bad.id}/decide`).set(as(admin.token)).send(body);
    await decide({ version: item.version, hide: true }).expect(400);
    const hidden = (
      await decide({ version: item.version, hide: true, reason: 'Insults' }).expect(200)
    ).body.data as AdminReview;
    expect(hidden.hiddenReason).toBe('Insults');

    // Gone from the count (now under five), and the student cannot undo it.
    expect((await page(c)).rating).toBeNull();
    expect((await rate(c, readers[0].token, 1).expect(409)).body.code).toBe('REVIEW_HIDDEN');
    await http.delete(own(c)).set(as(readers[0].token)).expect(409);
    expect((await team(c, '?stars=1')).data[0].hiddenReason).toBe('Insults');

    // Changed their mind: shown again. A new text may be reported anew.
    await decide({ version: hidden.version, hide: false }).expect(200);
    expect((await page(c)).rating?.count).toBe(5);
    await rate(c, readers[0].token, 1, 'Other text').expect(200);
    expect((await team(c, '?stars=1')).data[0].report).toBeNull();

    const audit = await owner.pool.query<{ action: string; workspace_id: string }>(
      `select action, workspace_id from audit_logs where entity_id = $1 order by occurred_at`,
      [bad.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'review.report',
      'review.hide',
      'review.keep',
    ]);
    expect(new Set(audit.rows.map((r) => r.workspace_id))).toEqual(
      new Set([c.teacher.workspaceId]),
    );
  });
});
