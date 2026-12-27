import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, WorkspaceDashboard } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// The team's console home over HTTP (M4.5b-1): figures by permission, kept 60 seconds, and the
// member's work waiting, counted on every visit.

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
  id: `dash-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('dashboard: the console home', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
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
    await owner.pool.end();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.dash@example.com`;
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

  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const slug = `dash-teacher-${next()}`;
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug })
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
    return { headers: as(teacher.token, workspaceId), workspaceId, ...teacher, slug };
  }

  const api = '/api/v1/workspace';

  /**
   * A course published 10 days ago with one lesson that has a ready video, and an exam of one
   * question that closed yesterday.
   */
  async function course() {
    const teacher = await teacherWorkspace();
    const { headers, workspaceId } = teacher;
    const c = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics, term one', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const base = `${api}/courses/${c.id}`;
    const unitId = (
      (await http.post(`${base}/units`).set(headers).send({ title: 'Motion' }).expect(201)).body
        .data as CourseDetail
    ).units[0].id;
    await http.post(`${base}/lessons`).set(headers).send({ unitId, title: 'Speed' }).expect(201);
    const built = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId, title: 'Motion quiz', kind: 'EXAM' })
        .expect(201)
    ).body.data as CourseDetail;
    const [lesson, item] = built.units[0].lessons;
    await http
      .post(`${api}/exams/${item.id}/questions`)
      .set(headers)
      .send({ kind: 'TRUE_FALSE', body: 'Speed can be negative.', points: 2, answer: false })
      .expect(201);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    const media = await owner.pool.query<{ id: string }>(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
       select $1, 'VIDEO', 'READY', 'LOCAL', 'x', 'speed.mp4', 'video/mp4', 1000, owner_user_id
       from workspaces where id = $1 returning id`,
      [workspaceId],
    );
    await owner.pool.query(
      `insert into lesson_media (workspace_id, lesson_id, media_asset_id, position) values ($1, $2, $3, 1)`,
      [workspaceId, lesson.id, media.rows[0].id],
    );
    await owner.pool.query(
      `update courses set publish_at = now() - interval '10 days' where id = $1`,
      [c.id],
    );
    return { teacher, course: c, lessonId: lesson.id, examId: item.id };
  }

  async function holder(
    c: Awaited<ReturnType<typeof course>>,
    opts: { daysAgo?: number; endsOn?: string | null } = {},
  ) {
    const student = await signUp('STUDENT');
    await http
      .post(`${api}/access`)
      .set(c.teacher.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: opts.endsOn ?? null,
      })
      .expect(201);
    if (opts.daysAgo) {
      await owner.pool.query(
        `update access_grants set created_at = now() - make_interval(days => $2) where student_user_id = $1`,
        [student.userId, opts.daysAgo],
      );
    }
    return { ...student, headers: as(student.token) };
  }

  async function member(workspaceId: string, permissions: string[]) {
    const user = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [workspaceId, user.userId, permissions],
    );
    return { ...user, headers: as(user.token, workspaceId) };
  }

  const cairoDay = (offsetDays = 0) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
      new Date(Date.now() + offsetDays * 86_400_000),
    );

  const dashboard = async (headers: Record<string, string>) =>
    (await http.get(`${api}/dashboard`).set(headers).expect(200)).body.data as WorkspaceDashboard;

  it('fills each part for its permission, keeps figures 60 seconds and counts work live', async () => {
    const c = await course();
    const { headers, workspaceId, userId } = c.teacher;
    const a = await holder(c);
    const b = await holder(c, { daysAgo: 3 });
    // A watched today and sent the exam, which now closes in two days.
    await owner.pool.query(
      `insert into lesson_progress (user_id, lesson_id, workspace_id, course_id, percent, completed_at)
       values ($1, $2, $3, $4, 100, now())`,
      [a.userId, c.lessonId, workspaceId, c.course.id],
    );
    await owner.pool.query(
      `update exams set closes_at = now() + interval '2 days' where lesson_id = $1`,
      [c.examId],
    );
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now(), 2, 2)`,
      [workspaceId, c.examId, a.userId],
    );
    // A new help request from A nobody holds, and an open alert on B.
    const about = {
      kind: 'LESSON',
      courseId: c.course.id,
      courseTitle: 'Physics, term one',
      lessonId: c.lessonId,
      title: 'Speed',
      attemptId: null,
    };
    const ticket = await owner.pool.query<{ id: string }>(
      `insert into tickets (workspace_id, student_user_id, course_id, about, last_at)
       values ($1, $2, $3, $4, now() - interval '3 hours') returning id`,
      [workspaceId, a.userId, c.course.id, JSON.stringify(about)],
    );
    await owner.pool.query(
      `insert into student_alerts (workspace_id, student_user_id, rule, key, details)
       values ($1, $2, 'INACTIVE', 'INACTIVE', '{}')`,
      [workspaceId, b.userId],
    );

    const first = await dashboard(headers);
    expect(first.students).toMatchObject({ holders: 2, added: 2 });
    expect(first.students?.series).toHaveLength(7);
    expect(first.students?.series.at(-1)).toEqual({ at: cairoDay(), value: 1 });
    expect(first.engagement).toEqual({ holders: 2, watched: 1 });
    expect(first.money).toMatchObject({
      month: { piasters: 0, count: 0 },
      before: { piasters: 0, count: 0 },
    });
    expect(first.deadlines).toEqual([
      expect.objectContaining({
        id: c.examId,
        kind: 'EXAM',
        title: 'Motion quiz',
        course: { id: c.course.id, title: 'Physics, term one' },
        holders: 2,
        sent: 1,
      }),
    ]);
    expect(first.work?.map((w) => [w.kind, w.count])).toEqual([
      ['HELP_WAITING', 1],
      ['FOLLOWUP_NEW', 1],
    ]);
    expect(first.work?.[0].since).toBeTruthy();

    // The figures are kept 60 seconds; the work moves at once.
    const ttl = await app
      .get(RedisService)
      .client.ttl(`dash:${workspaceId}:students:${cairoDay()}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
    await holder(c);
    await owner.pool.query(
      `update tickets set assignee_user_id = $2, assigned_at = now() where id = $1`,
      [ticket.rows[0].id, userId],
    );
    const again = await dashboard(headers);
    expect(again.students?.holders).toBe(2);
    expect(again.work?.map((w) => [w.kind, w.count])).toEqual([
      ['HELP_MINE', 1],
      ['FOLLOWUP_NEW', 1],
    ]);

    // Each member sees only the parts of their permissions.
    const nobody = await member(workspaceId, []);
    expect(await dashboard(nobody.headers)).toEqual({
      students: null,
      engagement: null,
      money: null,
      deadlines: null,
      work: null,
    });
    const helper = await member(workspaceId, ['support.ticket.view']);
    const helped = await dashboard(helper.headers);
    expect([helped.students, helped.money, helped.deadlines]).toEqual([null, null, null]);
    expect(helped.work).toEqual([]);
    const viewer = await member(workspaceId, ['reports.view']);
    const viewed = await dashboard(viewer.headers);
    expect(viewed.students?.holders).toBe(2);
    expect([viewed.money, viewed.deadlines, viewed.work]).toEqual([null, null, null]);
    const grader = await member(workspaceId, ['assessment.grade']);
    const graded = await dashboard(grader.headers);
    expect(graded.deadlines).toHaveLength(1);
    expect(graded.work).toEqual([]);
  });

  it('counts waiting transfers and marking for those who handle them', async () => {
    const c = await course();
    const { workspaceId } = c.teacher;
    const a = await holder(c);
    const assignment = (
      await http
        .post(`${api}/courses/${c.course.id}/lessons`)
        .set(c.teacher.headers)
        .send({
          unitId: (await http.get(`${api}/courses/${c.course.id}`).set(c.teacher.headers)).body.data
            .units[0].id,
          title: 'Homework',
          kind: 'ASSIGNMENT',
        })
        .expect(201)
    ).body.data as CourseDetail;
    const hw = assignment.units[0].lessons.find((l) => l.title === 'Homework')!;
    await owner.pool.query(
      `insert into hand_ins (workspace_id, assignment_id, student_user_id, submitted_at, late)
       values ($1, $2, $3, now() - interval '1 day', false)`,
      [workspaceId, hw.id, a.userId],
    );
    const grader = await member(workspaceId, ['assessment.grade']);
    expect((await dashboard(grader.headers)).work).toEqual([
      { kind: 'HAND_INS', count: 1, since: expect.any(String) },
    ]);
    const cashier = await member(workspaceId, [
      'commerce.receipt.view',
      'commerce.receipt.approve',
    ]);
    expect((await dashboard(cashier.headers)).work).toEqual([]);
  });
});
