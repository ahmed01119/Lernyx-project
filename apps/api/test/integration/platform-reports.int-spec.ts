import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PlatformActivity, PlatformGrowth, PlatformTeachers } from '@edu/shared';
import type { CourseDetail } from '@edu/shared';
import ExcelJS from 'exceljs';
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
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// The Super Admin's platform reports over HTTP (M4.5c-1): growth, activity, teachers and the
// teachers sheet, kept 5 minutes.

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
  id: `platrep-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe("platform reports: the Super Admin's view", () => {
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
    await owner.pool.end();
    await appDb.pool.end();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.platrep@example.com`;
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
    const slug = `platrep-teacher-${next()}`;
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

  const cairoDay = (offsetDays = 0) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
      new Date(Date.now() + offsetDays * 86_400_000),
    );
  /** Reads a downloaded file whole. */
  const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };
  async function admin() {
    const user = await signUp('STUDENT');
    const { secret } = await createPlatformAdmin(
      appDb.db,
      user.email,
      'integration-test-data-key-0123456789',
    );
    await http
      .post('/api/v1/admin/session/verify')
      .set(as(user.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    return as(user.token);
  }

  it('counts growth, activity and each teacher across the platform, kept 5 minutes', async () => {
    const c = await course();
    const { workspaceId, headers } = c.teacher;
    const a = await holder(c);
    const b = await holder(c, { daysAgo: 3 });
    // A watched and sent the exam; B asked for help. A team member's watching does not count.
    const media = await owner.pool.query<{ id: string }>(
      `select media_asset_id as id from lesson_media where lesson_id = $1`,
      [c.lessonId],
    );
    await owner.pool.query(
      `insert into watch_sessions (workspace_id, user_id, media_asset_id, lesson_id, is_staff)
       values ($1, $2, $3, $4, false), ($1, $5, $3, $4, true)`,
      [workspaceId, a.userId, media.rows[0].id, c.lessonId, c.teacher.userId],
    );
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now(), 2, 2)`,
      [workspaceId, c.examId, a.userId],
    );
    await owner.pool.query(
      `insert into tickets (workspace_id, student_user_id, course_id, about) values ($1, $2, $3, '{}')`,
      [workspaceId, b.userId, c.course.id],
    );
    const boss = await admin();
    const period = `from=${cairoDay(-6)}&to=${cairoDay()}`;

    // Teachers and students cannot see them.
    await http.get(`/api/v1/admin/reports/growth?${period}`).set(headers).expect(404);

    const growth = (await http.get(`/api/v1/admin/reports/growth?${period}`).set(boss).expect(200))
      .body.data as PlatformGrowth;
    expect(growth.bucket).toBe('DAY');
    expect(growth.addedSeries).toHaveLength(7);
    expect(growth.added).toBeGreaterThanOrEqual(3);
    expect(growth.active).toBeGreaterThanOrEqual(2);
    expect(growth.students).toBeGreaterThanOrEqual(growth.added);
    expect(growth.teachers.applied).toBeGreaterThanOrEqual(1);
    expect(growth.workspaces.ACTIVE).toBeGreaterThanOrEqual(1);

    const activity = (
      await http.get(`/api/v1/admin/reports/activity?${period}`).set(boss).expect(200)
    ).body.data as PlatformActivity;
    expect(activity.metrics.map((m) => m.metric)).toEqual([
      'WATCHERS',
      'EXAMS',
      'HAND_INS',
      'HELP',
      'REVIEWS',
    ]);
    for (const m of activity.metrics) {
      expect(m.series).toHaveLength(7);
      const sum = m.series.reduce((n, x) => n + x.value, 0);
      // Visits add up per day; watchers are counted once over the period.
      if (m.metric === 'WATCHERS') expect(m.total).toBeLessThanOrEqual(sum);
      else expect(sum).toBe(m.total);
    }
    const metric = (name: string) => activity.metrics.find((m) => m.metric === name)!;
    expect(metric('WATCHERS').total).toBeGreaterThanOrEqual(1);
    expect(metric('EXAMS').total).toBeGreaterThanOrEqual(1);
    expect(metric('HELP').total).toBeGreaterThanOrEqual(1);

    const list = (await http.get(`/api/v1/admin/reports/teachers?${period}`).set(boss).expect(200))
      .body.data as PlatformTeachers;
    const mine = list.teachers.find((t) => t.id === workspaceId)!;
    expect(mine).toMatchObject({
      slug: c.teacher.slug,
      status: 'ACTIVE',
      students: 2,
      added: 2,
      active: 2,
      storageBytes: 1000,
      storageLimitBytes: 100 * 1024 ** 3,
      plan: { name: { ar: 'فريق', en: 'Team' }, state: 'ACTIVE' },
    });
    expect(mine.lastActiveAt).toBeTruthy();

    // Kept 5 minutes: a new holder shows only once the cache is gone.
    const ttl = await app
      .get(RedisService)
      .client.ttl(`admrep:teachers:${cairoDay(-6)}:${cairoDay()}`);
    expect(ttl).toBeGreaterThan(60);
    expect(ttl).toBeLessThanOrEqual(300);
    await holder(c);
    const again = (await http.get(`/api/v1/admin/reports/teachers?${period}`).set(boss).expect(200))
      .body.data as PlatformTeachers;
    expect(again.teachers.find((t) => t.id === workspaceId)?.students).toBe(2);

    // The sheet, kept in the activity.
    const res = await http
      .get(`/api/v1/admin/reports/sheets/teachers?${period}&lang=en`)
      .set(boss)
      .buffer(true)
      .parse(binary)
      .expect(200);
    const book = new ExcelJS.Workbook();
    const body = res.body as Buffer;
    await book.xlsx.load(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    );
    const rows: unknown[][] = [];
    book.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    expect(rows[0][0]).toBe('Teacher');
    const row = rows.find((r) => r[2] === c.teacher.slug)!;
    expect(row.slice(3, 7)).toEqual(['Active', 2, 2, 2]);
    const kept = await owner.pool.query(
      `select 1 from audit_logs where action = 'admin.reports.export.teachers'`,
    );
    expect(kept.rowCount).toBeGreaterThanOrEqual(1);
  });
});
