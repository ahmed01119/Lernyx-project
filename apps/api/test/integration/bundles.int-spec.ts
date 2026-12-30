import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type Bundle,
  type CourseDetail,
  type PublicBundle,
  type PublicTeacher,
  type ReceiptDetail,
  type SalesReport,
  type StudentPayment,
  type TransferAccount,
  type TransferCheckout,
} from '@edu/shared';
import sharp from 'sharp';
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-bundles-'));

// Bundles over HTTP (M8.2): made and changed by the team, seen by anyone, paid for with one receipt
// that opens everything in them, as they were when it was sent.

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
  id: `bundles-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('bundles', () => {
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
    const identifier = `user${n}.bundles@example.com`;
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
  async function teacherWorkspace(maxStudents = 1000) {
    const plan = `BUNDLES_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `bundles-teacher-${next()}` })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('${plan}', 'فريق', 'Team')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, ${maxStudents}, 100, 50 from platform_plans where code = '${plan}'
      on conflict do nothing`);
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = '${plan}'`,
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

  /** Publishing needs lessons; the state alone matters here. */
  const publish = (courseId: string) =>
    owner.pool.query(
      `update courses set status = 'PUBLISHED', publish_at = now() - interval '1 hour' where id = $1`,
      [courseId],
    );

  async function shop(maxStudents?: number) {
    const teacher = await teacherWorkspace(maxStudents);
    const course = await priced(teacher.headers);
    await publish(course.id);
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        teacher.workspaceId,
      ])
    ).rows[0].slug;
    const account = (
      await http
        .post(`${api}/transfer-accounts`)
        .set(teacher.headers)
        .send({ method: 'INSTAPAY', account: 'Hany.K@instapay', holderName: 'Hany Kamal' })
        .expect(201)
    ).body.data as TransferAccount;
    return { ...teacher, course, slug, account };
  }
  type Shop = Awaited<ReturnType<typeof shop>>;

  /** A receipt like a transfer app's, different for each number. */
  const picture = (reference: string) =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2300">
          <rect width="1080" height="2300" fill="#fff"/><rect width="1080" height="420" fill="#5b2a86"/>
          <g font-family="sans-serif" font-size="90"><text x="90" y="700">300 EGP</text>
          ${[...reference].map((d, i) => `<rect x="${90 + i * 70}" y="${900 + Number(d) * 110}" width="50" height="70"/>`).join('')}
          </g></svg>`,
      ),
    )
      .png()
      .toBuffer();

  async function send(
    s: Shop,
    student: { token: string },
    reference: string,
    change: Record<string, string> = {},
    file?: Buffer | null,
  ) {
    const fields = {
      kind: 'COURSE',
      targetId: s.course.id,
      accountId: s.account.id,
      pricePiasters: '30000',
      reference,
      sender: '01012345678',
      ...change,
    };
    let req = http.post(`/api/v1/learn/t/${s.slug}/payments`).set(as(student.token));
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    if (file !== null) req = req.attach('receipt', file ?? (await picture(reference)), 'r.png');
    return req;
  }
  const ok = (res: { status: number; body: unknown }, status: number) => {
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return (res.body as { data: unknown }).data;
  };
  const refused = (res: { status: number; body: unknown }, status: number, code: string) =>
    expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
      status,
      code,
    });
  const checkout = async (s: Shop, student: { token: string }, bundle: Bundle) =>
    ok(
      await http
        .get(`/api/v1/learn/t/${s.slug}/bundles/${bundle.id}/checkout`)
        .set(as(student.token)),
      200,
    ) as TransferCheckout;
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  const fields = (items: { id: string }[], change: object = {}) => ({
    title: 'Physics, the whole year',
    description: null,
    items: items.map(({ id }) => ({ kind: 'COURSE', id })),
    pricePiasters: 50000,
    access: { kind: 'DAYS', days: 90 },
    ...change,
  });
  const put = (s: Shop, b: Bundle, change: object = {}) =>
    http
      .put(`${api}/bundles/${b.id}`)
      .set(s.headers)
      .send({ ...fields(b.items), onSale: b.onSale, version: b.version, ...change });
  /** A teacher selling two courses at 300 each, and both together at 500. */
  async function bundled() {
    const s = await shop();
    const second = await priced(s.headers);
    await publish(second.id);
    const [bundle] = ok(
      await http
        .post(`${api}/bundles`)
        .set(s.headers)
        .send(fields([s.course, second])),
      201,
    ) as Bundle[];
    return { ...s, second, bundle };
  }
  const pay = (
    s: Shop,
    student: { token: string },
    b: Bundle,
    reference: string,
    change: Record<string, string> = {},
  ) =>
    send(s, student, reference, {
      kind: 'BUNDLE',
      targetId: b.id,
      bundleVersion: String(b.version),
      pricePiasters: '50000',
      ...change,
    });
  const grants = async (student: { userId: string }) =>
    (
      await owner.pool.query<{ course: string; ends: string }>(
        `select course_id as course, ends_on::text as ends from access_grants
         where student_user_id = $1 order by id`,
        [student.userId],
      )
    ).rows;
  const publicPage = async (s: Shop) =>
    (await http.get(`/api/v1/public/teachers/${s.slug}`).expect(200)).body.data as PublicTeacher;

  it('is paid for once and opens everything in it', async () => {
    const s = await bundled();
    expect(s.bundle).toMatchObject({ state: 'ON_SALE', separatePiasters: 60000, sold: 0 });
    const [card] = (await publicPage(s)).bundles;
    expect(card).toMatchObject({ id: s.bundle.id, separatePiasters: 60000 });
    const page = ok(
      await http.get(`/api/v1/public/teachers/${s.slug}/bundles/${s.bundle.id}`),
      200,
    ) as PublicBundle;
    expect(page.courses.map((c) => c.id)).toEqual([s.course.id, s.second.id]);
    expect(page.transfer).toBe(true);

    const student = await signUp('STUDENT');
    const seen = await checkout(s, student, s.bundle);
    expect(seen).toMatchObject({ state: 'OPEN', bundleVersion: 1 });
    expect(seen.items.map((i) => i.adds)).toEqual([true, true]);
    const payment = ok(await pay(s, student, s.bundle, '900100300101'), 201) as StudentPayment;
    expect(payment.target).toMatchObject({ kind: 'BUNDLE', title: 'Physics, the whole year' });
    expect(payment.items).toHaveLength(2);
    // A course in a bundle someone is paying for is not deleted.
    refused(
      await http
        .delete(`${api}/courses/${s.second.id}`)
        .set(s.headers)
        .send({ version: s.second.version }),
      409,
      'COURSE_HAS_RECEIPTS',
    );

    const detail = ok(await approve(s, payment), 200) as ReceiptDetail;
    expect(detail).toMatchObject({ state: 'APPROVED', held: null });
    expect(detail.items.map((i) => i.held)).toEqual([
      { endsOn: inDays(90) },
      { endsOn: inDays(90) },
    ]);
    expect(await grants(student)).toEqual([
      { course: s.course.id, ends: inDays(90) },
      { course: s.second.id, ends: inDays(90) },
    ]);
    const mine = ok(await http.get('/api/v1/learn/payments').set(as(student.token)), 200);
    expect((mine as StudentPayment[])[0].items).toHaveLength(2);

    // One sale of 500 in the report, under the bundle's own name.
    const report = ok(
      await http.get(`${api}/reports/sales?from=${inDays(-1)}&to=${inDays(0)}`).set(s.headers),
      200,
    ) as SalesReport;
    expect(report.targets).toEqual([
      {
        target: { kind: 'BUNDLE', id: s.bundle.id, title: 'Physics, the whole year' },
        count: 1,
        piasters: 50000,
      },
    ]);
  });

  it('gives what was in it when the receipt was sent', async () => {
    const s = await bundled();
    const third = await priced(s.headers);
    await publish(third.id);
    const student = await signUp('STUDENT');
    const payment = ok(await pay(s, student, s.bundle, '900100300201'), 201) as StudentPayment;
    const [changed] = ok(await put(s, s.bundle, fields([s.course, third])), 200) as Bundle[];
    expect(changed).toMatchObject({ version: 2 });
    ok(await approve(s, payment), 200);
    expect((await grants(student)).map((g) => g.course)).toEqual([s.course.id, s.second.id]);

    // Someone who still sees the old one is told before their receipt is taken.
    const late = await signUp('STUDENT');
    refused(await pay(s, late, s.bundle, '900100300202'), 409, 'BUNDLE_CHANGED');
    ok(await pay(s, late, changed, '900100300202'), 201);
  });

  it('adds to what is held, and leaves alone what already lasts', async () => {
    const s = await bundled();
    const student = await signUp('STUDENT');
    const give = (courseId: string, endsOn: string | null) =>
      http
        .post(`${api}/access`)
        .set(s.headers)
        .send({ identifier: student.email, target: { kind: 'COURSE', id: courseId }, endsOn })
        .expect(201);
    await give(s.course.id, null);
    expect((await checkout(s, student, s.bundle)).items.map((i) => i.adds)).toEqual([false, true]);
    await give(s.second.id, inDays(10));
    const payment = ok(await pay(s, student, s.bundle, '900100300301'), 201) as StudentPayment;
    ok(await approve(s, payment), 200);
    expect(await grants(student)).toEqual([
      { course: s.course.id, ends: null },
      { course: s.second.id, ends: inDays(100) },
    ]);

    // Everything held for good: nothing to sell.
    const [forever] = ok(await put(s, s.bundle, { access: { kind: 'FOREVER' } }), 200) as Bundle[];
    const all = await signUp('STUDENT');
    for (const id of [s.course.id, s.second.id]) {
      await http
        .post(`${api}/access`)
        .set(s.headers)
        .send({ identifier: all.email, target: { kind: 'COURSE', id }, endsOn: null })
        .expect(201);
    }
    expect((await checkout(s, all, forever)).state).toBe('HELD');
    refused(await pay(s, all, forever, '900100300302'), 409, 'PAYMENT_ADDS_NOTHING');
  });

  it('shows only while all of it can be had, and takes coupons', async () => {
    const s = await bundled();
    const coupon = (code: string, target: object | null) =>
      http
        .post(`${api}/coupons`)
        .set(s.headers)
        .send({
          code,
          discount: { kind: 'PERCENT', percent: 10 },
          target,
          oncePerStudent: true,
          maxUses: null,
          expiresOn: null,
        })
        .expect(201);
    const targets = ok(await http.get(`${api}/coupons/targets`).set(s.headers), 200) as {
      id: string;
    }[];
    expect(targets.map((t) => t.id)).toContain(s.bundle.id);
    await coupon('BUNDLE10', { kind: 'BUNDLE', id: s.bundle.id });
    await coupon('COURSE10', { kind: 'COURSE', id: s.course.id });
    const student = await signUp('STUDENT');
    const tried = (code: string) =>
      http
        .post(`/api/v1/learn/t/${s.slug}/coupon`)
        .set(as(student.token))
        .send({ target: { kind: 'BUNDLE', id: s.bundle.id }, code });
    expect(ok(await tried('BUNDLE10'), 200)).toMatchObject({ pricePiasters: 45000 });
    refused(await tried('COURSE10'), 409, 'COUPON_NOT_FOR_THIS');

    await owner.pool.query(`update courses set status = 'DRAFT', publish_at = null where id = $1`, [
      s.second.id,
    ]);
    await app.get(RedisService).client.flushall();
    expect((await publicPage(s)).bundles).toEqual([]);
    expect((await checkout(s, student, s.bundle)).state).toBe('NOT_OFFERED');
    refused(await pay(s, student, s.bundle, '900100300401'), 409, 'PAYMENT_NOT_OFFERED');
    const [incomplete] = ok(await http.get(`${api}/bundles`).set(s.headers), 200) as Bundle[];
    expect(incomplete.state).toBe('INCOMPLETE');

    const [stopped] = ok(await put(s, s.bundle, { onSale: false }), 200) as Bundle[];
    expect(stopped).toMatchObject({ state: 'STOPPED', version: 2 });
    refused(await put(s, s.bundle), 409, 'VERSION_CONFLICT');
  });

  it('is kept to its own workspace and to those allowed', async () => {
    const s = await bundled();
    const other = await shop();
    const make = (body: object) => http.post(`${api}/bundles`).set(other.headers).send(body);
    refused(await make(fields([other.course, s.course])), 404, 'COURSE_NOT_FOUND');
    refused(await make(fields([other.course])), 400, 'VALIDATION_FAILED');
    refused(await make(fields([other.course, other.course])), 400, 'VALIDATION_FAILED');
    refused(await put(other, s.bundle), 404, 'BUNDLE_NOT_FOUND');
    const assistant = await signUp('TEACHER');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id) values ($1, $2)`,
      [s.workspaceId, assistant.userId],
    );
    refused(
      await http.get(`${api}/bundles`).set(as(assistant.token, s.workspaceId)),
      403,
      'PERMISSION_DENIED',
    );
  });
});
