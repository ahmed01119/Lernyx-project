import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type Coupon,
  type CourseDetail,
  type ReceiptDetail,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-coupons-'));

// Discount coupons over HTTP (M8.1): making and closing them, what they make a price, their limits,
// and a receipt sent with one, up to the teacher's sales figures.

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
  id: `coupons-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('discount coupons', () => {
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
    const identifier = `user${n}.coupons@example.com`;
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
    const plan = `COUPONS_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `coupons-teacher-${next()}` })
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
  const checkout = async (s: Shop, student: { token: string }) =>
    ok(
      await http
        .get(`/api/v1/learn/t/${s.slug}/courses/${s.course.id}/checkout`)
        .set(as(student.token)),
      200,
    ) as TransferCheckout;
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  const make = (s: Shop, change: object = {}) =>
    http
      .post(`${api}/coupons`)
      .set(s.headers)
      .send({
        code: 'ramadan-20',
        discount: { kind: 'PERCENT', percent: 20 },
        target: null,
        oncePerStudent: true,
        maxUses: null,
        expiresOn: null,
        ...change,
      });
  const put = (s: Shop, c: Coupon, change: object = {}) =>
    http
      .put(`${api}/coupons/${c.id}`)
      .set(s.headers)
      .send({
        maxUses: c.maxUses,
        expiresOn: c.expiresOn,
        active: c.active,
        version: c.version,
        ...change,
      });
  const list = async (s: Shop) =>
    ok(await http.get(`${api}/coupons`).set(s.headers), 200) as Coupon[];
  const tried = (s: Shop, student: { token: string }, code = 'RAMADAN20', id = s.course.id) =>
    http
      .post(`/api/v1/learn/t/${s.slug}/coupon`)
      .set(as(student.token))
      .send({ target: { kind: 'COURSE', id }, code });
  const withCoupon = { coupon: 'RAMADAN20', pricePiasters: '24000' };
  const reject = (s: Shop, p: { id: string; version: number }) =>
    http
      .post(`${api}/receipts/${p.id}/reject`)
      .set(s.headers)
      .send({ version: p.version, reason: 'UNCLEAR' })
      .expect(200);

  it('lowers the price from the payment page to the sales figures', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    expect((await checkout(s, student)).coupons).toBe(false);
    const [coupon] = ok(await make(s), 201) as Coupon[];
    expect(coupon).toMatchObject({ code: 'RAMADAN20', state: 'OPEN', target: null, accepted: 0 });
    expect((await checkout(s, student)).coupons).toBe(true);
    expect(ok(await tried(s, student, ' Ramadan 20 '), 200)).toEqual({
      code: 'RAMADAN20',
      pricePiasters: 24000,
      discountPiasters: 6000,
    });

    // The amount must be the one the coupon gives; without it, the full price.
    refused(
      await send(s, student, '900100200301', { ...withCoupon, pricePiasters: '30000' }),
      409,
      'PRICE_CHANGED',
    );
    refused(
      await send(s, student, '900100200301', { pricePiasters: '24000' }),
      409,
      'PRICE_CHANGED',
    );
    const payment = ok(await send(s, student, '900100200301', withCoupon), 201) as StudentPayment;
    expect(payment).toMatchObject({
      pricePiasters: 24000,
      coupon: { code: 'RAMADAN20', discountPiasters: 6000 },
    });
    expect((await list(s))[0]).toMatchObject({ waiting: 1, accepted: 0 });

    const detail = ok(await approve(s, payment), 200) as ReceiptDetail;
    expect(detail.coupon).toEqual({ code: 'RAMADAN20', discountPiasters: 6000, issue: null });
    expect((await list(s))[0]).toMatchObject({ waiting: 0, accepted: 1 });
    const sold = await owner.pool.query<{ paid: number }>(
      `select price_piasters as paid from payment_requests where workspace_id = $1 and state = 'APPROVED'`,
      [s.workspaceId],
    );
    expect(sold.rows).toEqual([{ paid: 24000 }]);

    // Once each: the same student cannot use it to buy more time.
    refused(await tried(s, student), 409, 'COUPON_ALREADY_USED');
    expect((await checkout(s, student)).coupons).toBe(false);
  });

  it('keeps to its limits, and a refused receipt gives its place back', async () => {
    const s = await shop();
    const [first, second] = [await signUp('STUDENT'), await signUp('STUDENT')];
    const [coupon] = ok(await make(s, { maxUses: 1 }), 201) as Coupon[];
    const one = ok(await send(s, first, '900100200401', withCoupon), 201) as StudentPayment;
    refused(await tried(s, second), 409, 'COUPON_USED_UP');
    expect((await list(s))[0].state).toBe('USED_UP');

    // Someone who had already sent the money is not refused: the reviewer is told.
    const two = ok(await send(s, second, '900100200402', withCoupon), 201) as StudentPayment;
    const seen = ok(await http.get(`${api}/receipts/${two.id}`).set(s.headers), 200);
    expect((seen as ReceiptDetail).coupon?.issue).toBe('USED_UP');
    await reject(s, two);
    await reject(s, one);
    expect((await list(s))[0]).toMatchObject({ state: 'OPEN', waiting: 0, accepted: 0 });

    // Closed since: only the student whose receipt was refused may send it again with it.
    ok(await put(s, coupon, { active: false }), 200);
    ok(await tried(s, first), 200);
    expect((await checkout(s, first)).coupons).toBe(true);
    refused(await tried(s, await signUp('STUDENT')), 409, 'COUPON_NOT_FOUND');
  });

  it('is for its own course, and never leaves nothing to pay', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    const other = await priced(s.headers);
    await publish(other.id);
    ok(await make(s, { target: { kind: 'COURSE', id: other.id } }), 201);
    refused(await tried(s, student), 409, 'COUPON_NOT_FOR_THIS');
    ok(await tried(s, student, 'RAMADAN20', other.id), 200);
    const big = { code: 'BIG', discount: { kind: 'AMOUNT', amountPiasters: 30000 } };
    ok(await make(s, big), 201);
    refused(await tried(s, student, 'BIG'), 409, 'COUPON_NOT_FOR_THIS');
    expect((await checkout(s, student)).coupons).toBe(false);
    refused(await tried(s, student, 'NOSUCH'), 404, 'COUPON_NOT_FOUND');

    // Another teacher's coupon is unknown here.
    refused(await tried(await shop(), student), 404, 'COUPON_NOT_FOUND');
  });

  it('is managed by those allowed to, one code once', async () => {
    const s = await shop();
    const [coupon] = ok(await make(s, { expiresOn: inDays(0) }), 201) as Coupon[];
    refused(await make(s, { code: 'RAMADAN 20' }), 409, 'COUPON_EXISTS');
    refused(await make(s, { code: 'OLD', expiresOn: inDays(-1) }), 400, 'VALIDATION_FAILED');
    refused(await put(s, coupon, { version: 9 }), 409, 'VERSION_CONFLICT');
    const stranger = await shop();
    refused(await put(stranger, coupon), 404, 'COUPON_NOT_FOUND');
    expect(await list(stranger)).toEqual([]);

    // Past its day: it does not work, but it can still be closed as it is.
    await owner.pool.query(`update coupons set expires_on = $2 where id = $1`, [
      coupon.id,
      inDays(-1),
    ]);
    refused(await tried(s, await signUp('STUDENT')), 409, 'COUPON_EXPIRED');
    const [closed] = ok(
      await put(s, coupon, { expiresOn: inDays(-1), active: false }),
      200,
    ) as Coupon[];
    expect(closed).toMatchObject({ state: 'CLOSED', version: 2 });

    const assistant = await signUp('TEACHER');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id) values ($1, $2)`,
      [s.workspaceId, assistant.userId],
    );
    refused(
      await http.get(`${api}/coupons`).set(as(assistant.token, s.workspaceId)),
      403,
      'PERMISSION_DENIED',
    );
  });
});
