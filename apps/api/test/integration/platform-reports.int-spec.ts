import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  PlatformActivity,
  PlatformGrowth,
  PlatformRenewals,
  PlatformRevenue,
  PlatformTeachers,
} from '@edu/shared';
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

// The Super Admin's platform reports over HTTP (M4.5c): growth, activity, teachers and the
// teachers sheet, kept 5 minutes (M4.5c-1); revenue, renewals and the payments sheet (M4.5c-2).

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

  /** Reads a downloaded sheet's rows, the header first. */
  async function sheetRows(url: string, headers: Record<string, string>) {
    const res = await http.get(url).set(headers).buffer(true).parse(binary).expect(200);
    const book = new ExcelJS.Workbook();
    const body = res.body as Buffer;
    await book.xlsx.load(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    );
    const rows: unknown[][] = [];
    book.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    return rows;
  }

  it('counts revenue by paid date, lists renewals live and exports the payments', async () => {
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('PLATREP_PRO', 'محترف', 'Pro')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants, prices)
      select id, 1, 1000, 100, 50, '{"1": 50000}' from platform_plans where code = 'PLATREP_PRO'
      on conflict do nothing`);
    const planId = (
      await owner.pool.query<{ id: string }>(
        `select id from platform_plans where code = 'PLATREP_PRO'`,
      )
    ).rows[0].id;
    const ends = (workspaceId: string, interval: string, trial = false) =>
      owner.pool.query(
        `update workspace_subscriptions set ends_at = now() + $2::interval, is_trial = $3
         where workspace_id = $1`,
        [workspaceId, interval, trial],
      );
    // Paid time ends in 10 days; ended 2 days ago (grace); a trial ends in 60 days.
    const soon = await teacherWorkspace();
    await ends(soon.workspaceId, '10 days');
    const grace = await teacherWorkspace();
    await ends(grace.workspaceId, '-2 days');
    const later = await teacherWorkspace();
    await ends(later.workspaceId, '60 days', true);
    const boss = await admin();

    await http.get('/api/v1/admin/reports/renewals').set(soon.headers).expect(404);
    const due = async () =>
      (
        (await http.get('/api/v1/admin/reports/renewals').set(boss).expect(200)).body
          .data as PlatformRenewals
      ).renewals;
    let list = await due();
    expect(list[0].state).toBe('GRACE');
    expect(list.find((r) => r.id === grace.workspaceId)?.state).toBe('GRACE');
    expect(list.find((r) => r.id === soon.workspaceId)).toMatchObject({
      state: 'ACTIVE',
      slug: soon.slug,
      plan: { ar: 'فريق', en: 'Team' },
    });
    expect(list.find((r) => r.id === later.workspaceId)).toBeUndefined();

    // A renewal for "soon" (queued after its paid time), a first paid plan for "later".
    const record = (workspaceId: string, payment: Record<string, unknown>) =>
      http
        .post(`/api/v1/admin/workspaces/${workspaceId}/subscriptions`)
        .set(boss)
        .send({ planId, periodMonths: 1, payment })
        .expect(201);
    await record(soon.workspaceId, {
      amountPiasters: 50000,
      method: 'INSTAPAY',
      reference: 'PLATREP-IP-1',
      notes: 'an internal note',
    });
    await record(later.workspaceId, {
      amountPiasters: 30000,
      method: 'CASH',
      paidAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    });
    // Off the list at once: renewals are never cached.
    list = await due();
    expect(list.find((r) => r.id === soon.workspaceId)).toBeUndefined();
    expect(list.find((r) => r.id === grace.workspaceId)).toBeDefined();

    const period = `from=${cairoDay(-6)}&to=${cairoDay()}`;
    const revenue = (
      await http.get(`/api/v1/admin/reports/revenue?${period}`).set(boss).expect(200)
    ).body.data as PlatformRevenue;
    expect(revenue.payments.series).toHaveLength(7);
    expect(revenue.payments.series.reduce((n, x) => n + x.value, 0)).toBe(
      revenue.payments.piasters,
    );
    expect(revenue.payments.piasters).toBeGreaterThanOrEqual(80000);
    expect(revenue.newPaid + revenue.renewals).toBe(revenue.payments.count);
    expect(revenue.newPaid).toBeGreaterThanOrEqual(1);
    expect(revenue.renewals).toBeGreaterThanOrEqual(1);
    expect(revenue.states.GRACE).toBeGreaterThanOrEqual(1);
    expect(revenue.plans.find((x) => x.id === planId)).toMatchObject({
      name: { ar: 'محترف', en: 'Pro' },
      count: 2,
      piasters: 80000,
      // Both bought time queued after what they have now (same limits), so nobody is on it yet.
      workspaces: 0,
    });
    const method = (m: string) => revenue.methods.find((x) => x.method === m);
    expect(method('INSTAPAY')?.piasters).toBeGreaterThanOrEqual(50000);
    expect(method('CASH')?.piasters).toBeGreaterThanOrEqual(30000);
    expect(revenue.sales.sources.map((x) => x.source)).toEqual(['RECEIPT', 'CODE', 'MANUAL']);
    expect(revenue.sales.series).toHaveLength(7);
    expect(revenue.sales.pending).toBeGreaterThanOrEqual(0);

    // The payments sheet: no notes, and kept in the activity.
    const rows = await sheetRows(`/api/v1/admin/reports/sheets/payments?${period}&lang=en`, boss);
    expect(rows[0]).toEqual([
      'Date',
      'Teacher',
      'Account owner',
      'Plan',
      'Months',
      'Kind',
      'Amount (EGP)',
      'Paid by',
      'Reference',
      'Recorded by',
    ]);
    const row = rows.find((r) => r[8] === 'PLATREP-IP-1')!;
    expect(row.slice(3, 8)).toEqual(['Pro', 1, 'Renewal', 500, 'InstaPay']);
    expect(String(row[9])).toMatch(/^User \d+$/);
    expect(rows.find((r) => r[7] === 'Cash' && r[6] === 300)?.[5]).toBe('New subscription');
    expect(JSON.stringify(rows)).not.toContain('an internal note');
    const kept = await owner.pool.query(
      `select 1 from audit_logs where action = 'admin.reports.export.payments'`,
    );
    expect(kept.rowCount).toBeGreaterThanOrEqual(1);
  });
});
