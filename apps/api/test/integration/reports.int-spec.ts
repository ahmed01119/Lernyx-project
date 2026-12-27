import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, MarksReport, SalesReport, StudentsReport } from '@edu/shared';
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
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// The teacher's reports over HTTP (M4.5a): students, marks and sales over a period, and the
// Excel sheets.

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
  id: `reports-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe("reports: the teacher's reports", () => {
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
    const identifier = `user${n}.reports@example.com`;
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
    const slug = `reports-teacher-${next()}`;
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
  /** Reads a downloaded file whole. */
  const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };
  async function sheet(headers: Record<string, string>, path: string) {
    const res = await http
      .get(`${api}/reports/sheets/${path}`)
      .set(headers)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const book = new ExcelJS.Workbook();
    const body = res.body as Buffer;
    await book.xlsx.load(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    );
    const ws = book.worksheets[0];
    const rows: unknown[][] = [];
    ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    return { rows, rtl: ws.views[0]?.rightToLeft ?? false };
  }

  it('counts students, marks and sales in a period, for those allowed', async () => {
    const c = await course();
    const { headers, workspaceId } = c.teacher;
    await http
      .put(`${api}/courses/${c.course.id}/price`)
      .set(headers)
      .send({ pricePiasters: 30000, access: { kind: 'DAYS', days: 30 } })
      .expect(200);
    // A by a code, B by hand.
    const batch = (
      await http
        .post(`${api}/code-batches`)
        .set(headers)
        .send({
          target: { kind: 'COURSE', id: c.course.id },
          count: 2,
          label: 'Cards',
          access: { kind: 'DAYS', days: 30 },
          redeemBy: null,
        })
        .expect(201)
    ).body.data as { id: string };
    const codes = (await http.get(`${api}/code-batches/${batch.id}/export`).set(headers)).body.data
      .codes as { code: string }[];
    const a = await signUp('STUDENT');
    await http
      .post('/api/v1/access-codes/redeem')
      .set(as(a.token))
      .send({ code: codes[0].code })
      .expect(200);
    await holder(c);
    // A finished the lesson and sat the exam, which closed an hour ago; B never did.
    await owner.pool.query(
      `insert into lesson_progress (user_id, lesson_id, workspace_id, course_id, percent, completed_at)
       values ($1, $2, $3, $4, 100, now())`,
      [a.userId, c.lessonId, workspaceId, c.course.id],
    );
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now() - interval '2 hours', 2, 2)`,
      [workspaceId, c.examId, a.userId],
    );
    await owner.pool.query(
      `update exams set closes_at = now() - interval '1 hour' where lesson_id = $1`,
      [c.examId],
    );

    const period = `from=${cairoDay(-6)}&to=${cairoDay()}`;
    const students = (await http.get(`${api}/reports/students?${period}`).set(headers).expect(200))
      .body.data as StudentsReport;
    expect(students).toMatchObject({ holders: 2, added: 2, bucket: 'DAY' });
    expect(students.addedSeries).toHaveLength(7);
    expect(students.addedSeries.at(-1)).toEqual({ at: cairoDay(), value: 2 });
    expect(students.courses).toEqual([
      {
        course: { id: c.course.id, title: 'Physics, term one' },
        holders: 2,
        added: 2,
        watchedWeek: 1,
        progress: 50,
        ended: 0,
      },
    ]);

    const marks = (await http.get(`${api}/reports/marks?${period}`).set(headers).expect(200)).body
      .data as MarksReport;
    expect(marks.items).toEqual([
      {
        id: c.examId,
        kind: 'EXAM',
        title: 'Motion quiz',
        course: { id: c.course.id, title: 'Physics, term one' },
        sat: 1,
        average: 100,
        passed: null,
        missed: 1,
        waiting: 0,
      },
    ]);

    const sales = (await http.get(`${api}/reports/sales?${period}`).set(headers).expect(200)).body
      .data as SalesReport;
    expect(sales.sources).toEqual([
      { source: 'RECEIPT', count: 0, piasters: 0 },
      { source: 'CODE', count: 1, piasters: 30000 },
      expect.objectContaining({ source: 'MANUAL', count: 1 }),
    ]);
    expect(sales.series.reduce((n, p) => n + p.value, 0)).toBe(30000);
    expect(sales.targets[0]).toMatchObject({
      target: { kind: 'COURSE', id: c.course.id },
      count: 2,
    });

    // A long period counts by month; a wrong one is refused.
    const year = (
      await http
        .get(`${api}/reports/students?from=2026-01-01&to=2026-12-31`)
        .set(headers)
        .expect(200)
    ).body.data as StudentsReport;
    expect([year.bucket, year.addedSeries.length]).toEqual(['MONTH', 12]);
    await http
      .get(`${api}/reports/students?from=2026-02-01&to=2026-01-01`)
      .set(headers)
      .expect(400);
    await http
      .get(`${api}/reports/students?from=2025-01-01&to=2026-12-31`)
      .set(headers)
      .expect(400);

    // Rights: the reports, then money, then sheets.
    const viewer = await member(workspaceId, ['reports.view']);
    await http.get(`${api}/reports/marks?${period}`).set(viewer.headers).expect(200);
    await http.get(`${api}/reports/sales?${period}`).set(viewer.headers).expect(403);
    await http.get(`${api}/reports/sheets/students`).set(viewer.headers).expect(403);
    const money = await member(workspaceId, ['reports.financial.view']);
    await http.get(`${api}/reports/sales?${period}`).set(money.headers).expect(200);
    await http.get(`${api}/reports/sheets/sales?${period}`).set(money.headers).expect(403);
  });

  it("gives Excel sheets of students, a course's marks and sales, kept in the activity", async () => {
    const c = await course();
    const { headers, workspaceId } = c.teacher;
    const a = await holder(c);
    await holder(c);
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now(), 1, 2)`,
      [workspaceId, c.examId, a.userId],
    );
    const list = await sheet(headers, 'students');
    expect(list.rtl).toBe(true);
    expect(list.rows).toHaveLength(3);
    expect(list.rows[0]).toEqual([
      'الاسم',
      'الهاتف',
      'البريد الإلكتروني',
      'الكورسات والكتب',
      'آخر يوم في الاشتراك',
      'التقدم',
      'آخر مشاهدة',
      'متوسط الدرجات',
    ]);
    const marks = await sheet(headers, `marks?courseId=${c.course.id}&lang=en`);
    expect(marks.rtl).toBe(false);
    expect(marks.rows[0]).toEqual(['Name', 'Phone', 'Motion quiz (out of 2)']);
    const ofA = marks.rows.find((r) => r[1] === a.email);
    expect(ofA?.[2]).toBe(1);
    const sales = await sheet(headers, `sales?from=${cairoDay(-1)}&to=${cairoDay()}`);
    expect(sales.rows).toHaveLength(3);
    expect(sales.rows[1][1]).toBe('إضافة يدوية');
    const kept = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where workspace_id = $1 and action like 'reports.export.%' order by action`,
      [workspaceId],
    );
    expect(kept.rows.map((r) => r.action)).toEqual([
      'reports.export.marks',
      'reports.export.sales',
      'reports.export.students',
    ]);
    await http.get(`${api}/reports/sheets/marks`).set(headers).expect(400);
  });
});
