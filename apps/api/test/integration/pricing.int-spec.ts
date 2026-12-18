import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type BookDetail,
  cairoToday,
  type CourseDetail,
  type Pricing,
  type PublicCourse,
  type PublicTeacher,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-price-'));

// Prices over HTTP (M2.1): setting, changing and removing a course's or book's price and access
// terms, and what visitors see.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'sa3r-el-kors-2026';
const device = (n: number) => ({
  id: `price-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('prices', () => {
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
    const identifier = `user${n}.price@example.com`;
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
    const slug = `price-teacher-${next()}`;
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
    return {
      headers: as(teacher.token, workspaceId),
      workspaceId,
      slug,
      token: teacher.token,
      userId: teacher.userId,
    };
  }

  const api = '/api/v1/workspace';

  async function newCourse(headers: Record<string, string>) {
    return (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
  }

  const inDays = (days: number) => cairoToday(new Date(Date.now() + days * 86_400_000));

  it('sets, changes and removes a course price, and shows it to visitors once live', async () => {
    const { headers, slug } = await teacherWorkspace();
    const course = await newCourse(headers);
    const price = `${api}/courses/${course.id}/price`;
    expect((await http.get(price).set(headers).expect(200)).body.data).toBeNull();

    // Checked: amount, and an end day that has not passed.
    const low = await http
      .put(price)
      .set(headers)
      .send({ pricePiasters: 50, access: { kind: 'FOREVER' } })
      .expect(400);
    expect(low.body.errors).toEqual([{ field: 'pricePiasters', code: 'TOO_LOW' }]);
    const past = await http
      .put(price)
      .set(headers)
      .send({ pricePiasters: 35_000, access: { kind: 'UNTIL_DATE', until: inDays(-1) } })
      .expect(400);
    expect(past.body.errors).toEqual([{ field: 'access.until', code: 'PAST' }]);

    const until = inDays(200);
    const set = (
      await http
        .put(price)
        .set(headers)
        .send({ pricePiasters: 35_000, access: { kind: 'UNTIL_DATE', until } })
        .expect(200)
    ).body.data as Pricing;
    expect(set).toMatchObject({
      pricePiasters: 35_000,
      access: { kind: 'UNTIL_DATE', until },
      onSale: true,
      version: 1,
    });

    // A draft course shows nowhere; once live, its card and page carry the price.
    expect(
      ((await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body.data as PublicTeacher)
        .courses,
    ).toEqual([]);
    await owner.pool.query(
      `update courses set status = 'PUBLISHED', publish_at = now() where id = $1`,
      [course.id],
    );
    await app.get(RedisService).client.flushall();
    const teacher = (await http.get(`/api/v1/public/teachers/${slug}`).expect(200)).body
      .data as PublicTeacher;
    expect(teacher.courses[0].price).toEqual({
      pricePiasters: 35_000,
      access: { kind: 'UNTIL_DATE', until },
    });

    // Changing needs the version read.
    await http
      .put(price)
      .set(headers)
      .send({ pricePiasters: 30_000, access: { kind: 'DAYS', days: 90 } })
      .expect(409);
    const changed = (
      await http
        .put(price)
        .set(headers)
        .send({ pricePiasters: 30_000, access: { kind: 'DAYS', days: 90 }, version: 1 })
        .expect(200)
    ).body.data as Pricing;
    expect(changed).toMatchObject({ access: { kind: 'DAYS', days: 90 }, version: 2 });
    const page = (
      await http.get(`/api/v1/public/teachers/${slug}/courses/${course.id}`).expect(200)
    ).body.data as PublicCourse;
    expect(page.price).toEqual({ pricePiasters: 30_000, access: { kind: 'DAYS', days: 90 } });

    // Removed: off sale, kept for the record; visitors no longer see a price.
    await http.delete(`${price}?version=1`).set(headers).expect(409);
    const removed = (await http.delete(`${price}?version=2`).set(headers).expect(200)).body
      .data as Pricing;
    expect(removed).toMatchObject({ onSale: false, version: 3 });
    await http.delete(`${price}?version=3`).set(headers).expect(404);
    const after = (
      await http.get(`/api/v1/public/teachers/${slug}/courses/${course.id}`).expect(200)
    ).body.data as PublicCourse;
    expect(after.price).toBeNull();

    // Set again: back on sale.
    const again = (
      await http
        .put(price)
        .set(headers)
        .send({ pricePiasters: 25_000, access: { kind: 'FOREVER' }, version: 3 })
        .expect(200)
    ).body.data as Pricing;
    expect(again).toMatchObject({ onSale: true, access: { kind: 'FOREVER' }, version: 4 });

    const audit = await owner.pool.query(
      `select action from audit_logs where entity_id = $1 and action like 'commerce.%' order by occurred_at, id`,
      [course.id],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'commerce.price.set',
      'commerce.price.set',
      'commerce.price.remove',
      'commerce.price.set',
    ]);
  });

  it('prices books too, and keeps prices inside their workspace', async () => {
    const { headers } = await teacherWorkspace();
    const book = (
      await http
        .post(`${api}/books`)
        .set(headers)
        .send({ title: 'Physics notes', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as BookDetail;
    const price = `${api}/books/${book.id}/price`;
    const set = (
      await http
        .put(price)
        .set(headers)
        .send({ pricePiasters: 12_000, access: { kind: 'FOREVER' } })
        .expect(200)
    ).body.data as Pricing;
    expect(set).toMatchObject({ pricePiasters: 12_000, access: { kind: 'FOREVER' } });
    expect(((await http.get(price).set(headers).expect(200)).body.data as Pricing).version).toBe(1);

    const other = await teacherWorkspace();
    await http.get(price).set(other.headers).expect(404);
    await http
      .put(price)
      .set(other.headers)
      .send({ pricePiasters: 1_000, access: { kind: 'FOREVER' } })
      .expect(404);
    const course = await newCourse(headers);
    await http.get(`${api}/courses/${course.id}/price`).set(other.headers).expect(404);

    // A removed course has no price to read.
    await http.delete(`${api}/courses/${course.id}`).set(headers).expect(204);
    await http.get(`${api}/courses/${course.id}/price`).set(headers).expect(404);
  });
});
