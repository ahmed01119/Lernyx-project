import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type BookDetail,
  cairoToday,
  type CodeBatch,
  type CodeBatchDetail,
  type CodeExport,
  type CourseDetail,
  normalizeCode,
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
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-codes-'));

// Prepaid code batches over HTTP (M2.2a): making them, codes never stored or shown in the clear,
// printing them again (audited), disabling lost ones, and courses or books with usable codes.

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
  id: `codes-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('access codes', () => {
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
    const identifier = `user${n}.codes@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `codes-teacher-${next()}` })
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
  const inDays = (days: number) => cairoToday(new Date(Date.now() + days * 86_400_000));

  async function priced(headers: Record<string, string>) {
    const course = await createCourse(headers);
    await http
      .put(`${api}/courses/${course.id}/price`)
      .set(headers)
      .send({ pricePiasters: 30000, access: { kind: 'DAYS', days: 30 } })
      .expect(200);
    return course;
  }

  it('makes a batch, keeps codes hidden, prints them again and disables lost ones', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const course = await priced(headers);
    const target = { kind: 'COURSE', id: course.id };

    // Checks on what is asked for.
    const body = {
      target,
      count: 25,
      label: 'Haram centre',
      access: { kind: 'DAYS', days: 30 },
      redeemBy: inDays(10),
    };
    for (const [change, field, code] of [
      [{ count: 0 }, 'count', 'TOO_LOW'],
      [{ count: 501 }, 'count', 'TOO_HIGH'],
      [{ label: ' ' }, 'label', 'REQUIRED'],
      [{ redeemBy: inDays(-1) }, 'redeemBy', 'PAST'],
      [{ access: { kind: 'UNTIL_DATE', until: inDays(-1) } }, 'access.until', 'PAST'],
    ] as const) {
      await http
        .post(`${api}/code-batches`)
        .set(headers)
        .send({ ...body, ...change })
        .expect(400)
        .expect((res) => expect(res.body.errors).toContainEqual({ field, code }));
    }

    // The target offers its price terms.
    const targets = (await http.get(`${api}/code-batches/targets`).set(headers).expect(200)).body
      .data as { id: string; access: unknown }[];
    expect(targets.find((t) => t.id === course.id)?.access).toEqual({ kind: 'DAYS', days: 30 });

    const batch = (await http.post(`${api}/code-batches`).set(headers).send(body).expect(201)).body
      .data as CodeBatch;
    expect(batch).toMatchObject({
      label: 'Haram centre',
      count: 25,
      available: 25,
      redeemed: 0,
      disabled: 0,
      expired: false,
      access: { kind: 'DAYS', days: 30 },
      redeemBy: inDays(10),
      target: { kind: 'COURSE', id: course.id, title: 'Physics, term one' },
    });
    expect(batch.createdBy).toBeTruthy();

    // The batch page shows tails only.
    const detail = (await http.get(`${api}/code-batches/${batch.id}`).set(headers).expect(200)).body
      .data as CodeBatchDetail;
    expect(detail.codes).toHaveLength(25);
    expect(detail.codes.every((c) => c.state === 'AVAILABLE' && c.tail.length === 4)).toBe(true);

    // Printing again gives every code in full, distinct, matching the tails; it is audited.
    const printed = (
      await http
        .get(`${api}/code-batches/${batch.id}/export`)
        .set(headers)
        .expect(200)
        .expect('Cache-Control', 'no-store')
    ).body.data as CodeExport;
    const codes = printed.codes.map((c) => normalizeCode(c.code)!);
    expect(codes.every(Boolean)).toBe(true);
    expect(new Set(codes).size).toBe(25);
    expect(codes.map((c) => c.slice(-4))).toEqual(detail.codes.map((c) => c.tail));
    expect(JSON.stringify(detail)).not.toContain(codes[0]);

    // The database keeps no code in the clear.
    const stored = await owner.pool.query<{ code_hash: string; code_sealed: string }>(
      `select code_hash, code_sealed from access_codes where batch_id = $1`,
      [batch.id],
    );
    const dump = JSON.stringify(stored.rows);
    expect(codes.some((c) => dump.includes(c))).toBe(false);

    // Disabling one code.
    const lost = detail.codes[0];
    await http
      .post(`${api}/access-codes/${lost.id}/disable`)
      .set(headers)
      .send({ version: lost.version + 1 })
      .expect(409);
    await http
      .post(`${api}/access-codes/${lost.id}/disable`)
      .set(headers)
      .send({ version: lost.version })
      .expect(204);
    await http
      .post(`${api}/access-codes/${lost.id}/disable`)
      .set(headers)
      .send({ version: lost.version + 1 })
      .expect(404)
      .expect((res) => expect(res.body.code).toBe('ACCESS_CODE_NOT_FOUND'));

    // A course with usable codes is not deleted.
    await http
      .delete(`${api}/courses/${course.id}`)
      .set(headers)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('COURSE_HAS_CODES'));

    // Disabling the rest of the batch.
    const after = (
      await http
        .post(`${api}/code-batches/${batch.id}/disable`)
        .set(headers)
        .send({ version: batch.version })
        .expect(200)
    ).body.data as CodeBatch;
    expect(after).toMatchObject({ available: 0, disabled: 25, version: batch.version + 1 });
    const list = (await http.get(`${api}/code-batches`).set(headers).expect(200)).body
      .data as CodeBatch[];
    expect(list.map((b) => b.id)).toEqual([batch.id]);

    const actions = (
      await owner.pool.query<{ action: string }>(
        `select action from audit_logs where workspace_id = $1 and action like 'commerce.code%'
         order by occurred_at, id`,
        [workspaceId],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'commerce.codes.generate',
      'commerce.codes.export',
      'commerce.code.disable',
      'commerce.codes.disable',
    ]);

    // Nothing usable is left: the course can go.
    await http.delete(`${api}/courses/${course.id}`).set(headers).expect(204);
  });

  it('keeps batches to their workspace and lets expired codes go', async () => {
    const a = await teacherWorkspace();
    const b = await teacherWorkspace();
    const book = (
      await http
        .post(`${api}/books`)
        .set(a.headers)
        .send({ title: 'Physics notes', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as BookDetail;
    const batch = (
      await http
        .post(`${api}/code-batches`)
        .set(a.headers)
        .send({
          target: { kind: 'BOOK', id: book.id },
          count: 3,
          label: 'Online',
          access: { kind: 'FOREVER' },
          redeemBy: null,
        })
        .expect(201)
    ).body.data as CodeBatch;
    expect(batch.redeemBy).toBeNull();

    // Another workspace sees nothing of it, and cannot make codes for the other's book.
    await http.get(`${api}/code-batches/${batch.id}`).set(b.headers).expect(404);
    await http.get(`${api}/code-batches/${batch.id}/export`).set(b.headers).expect(404);
    expect((await http.get(`${api}/code-batches`).set(b.headers).expect(200)).body.data).toEqual(
      [],
    );
    await http
      .post(`${api}/code-batches`)
      .set(b.headers)
      .send({
        target: { kind: 'BOOK', id: book.id },
        count: 1,
        label: 'x',
        access: { kind: 'FOREVER' },
        redeemBy: null,
      })
      .expect(404);

    // Usable codes keep the book.
    await http
      .delete(`${api}/books/${book.id}`)
      .set(a.headers)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('BOOK_HAS_CODES'));

    // Past its last day to use, the batch is expired and no longer holds the book.
    await owner.pool.query(`update access_code_batches set redeem_by = $2 where id = $1`, [
      batch.id,
      inDays(-1),
    ]);
    const expired = (await http.get(`${api}/code-batches/${batch.id}`).set(a.headers).expect(200))
      .body.data as CodeBatchDetail;
    expect(expired.expired).toBe(true);
    await http.delete(`${api}/books/${book.id}`).set(a.headers).expect(204);
  });
});
