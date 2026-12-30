import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type Bundle,
  type CourseDetail,
  type NotificationItem,
  type PublicCourse,
  type SalesReport,
  type StudentPayment,
  type RedeemResult,
  type TeamGift,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-gifts-'));

// Gifts over HTTP (M8.4): where the teacher allows it, a student or a parent pays for somebody else;
// accepting the receipt gives them a code that opens the course or bundle once, for whoever uses it.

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
  id: `gifts-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('gifts', () => {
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

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT') {
    const n = next();
    const identifier = `user${n}.gifts@example.com`;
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
    const plan = `GIFTS_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `gifts-teacher-${next()}` })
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
  /** Counted in calendar days: hours would land a day off near midnight when summer time starts. */
  const inDays = (days: number) =>
    new Date(Date.parse(cairoToday()) + days * 86_400_000).toISOString().slice(0, 10);

  async function priced(headers: Record<string, string>, giftable: boolean) {
    const course = await createCourse(headers);
    await http
      .put(`${api}/courses/${course.id}/price`)
      .set(headers)
      .send({
        pricePiasters: 100000,
        access: { kind: 'DAYS', days: 120 },
        installments: { count: 3, everyDays: 30 },
        giftable,
      })
      .expect(200);
    return course;
  }

  /** Publishing needs lessons; the state alone matters here. */
  const publish = (courseId: string) =>
    owner.pool.query(
      `update courses set status = 'PUBLISHED', publish_at = now() - interval '1 hour' where id = $1`,
      [courseId],
    );

  async function shop({
    maxStudents,
    giftable = true,
  }: { maxStudents?: number; giftable?: boolean } = {}) {
    const teacher = await teacherWorkspace(maxStudents);
    const course = await priced(teacher.headers, giftable);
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
      pricePiasters: '100000',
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
  const PART = { COURSE: 'courses', BUNDLE: 'bundles' } as const;
  const checkout = async (
    s: Shop,
    student: { token: string },
    target: { kind: keyof typeof PART; id: string } = { kind: 'COURSE', id: s.course.id },
    gift = true,
  ) =>
    ok(
      await http
        .get(`/api/v1/learn/t/${s.slug}/${PART[target.kind]}/${target.id}/checkout?gift=${gift}`)
        .set(as(student.token)),
      200,
    ) as TransferCheckout;
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  let reference = 800_000_000_000;
  const GIFT = { gift: 'true' };
  const mine = async (payer: { token: string }) =>
    ok(await http.get('/api/v1/learn/payments').set(as(payer.token)), 200) as StudentPayment[];
  /** Pays for a gift and has it accepted; the code to send. */
  async function bought(
    s: Shop,
    payer: { token: string },
    fields: Record<string, string> = {},
  ): Promise<string> {
    const sent = ok(
      await send(s, payer, String(++reference), { ...GIFT, ...fields }),
      201,
    ) as StudentPayment;
    expect(sent.gift).toEqual({ state: null, code: null, usedAt: null });
    ok(await approve(s, sent), 200);
    const told = (await mine(payer)).find((p) => p.id === sent.id)!;
    expect(told.gift).toMatchObject({ state: 'READY', usedAt: null });
    return told.gift!.code!;
  }
  const redeem = (student: { token: string }, code: string) =>
    http.post('/api/v1/access-codes/redeem').set(as(student.token)).send({ code });
  const gifts = async (s: Shop, state = 'open') =>
    ok(await http.get(`${api}/gifts?state=${state}`).set(s.headers), 200) as TeamGift[];
  const told = async (who: { token: string }) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(who.token)).expect(200)).body
        .data as NotificationItem[]
    ).map((n) => [n.kind, n.link]);
  const grants = async (who: { userId: string }) =>
    (
      await owner.pool.query<{ ends: string | null }>(
        `select ends_on::text as ends from access_grants where student_user_id = $1 order by id`,
        [who.userId],
      )
    ).rows.map((r) => r.ends);

  it('is off until the teacher allows it, and off again when they say so', async () => {
    const s = await shop({ giftable: false });
    const student = await signUp('STUDENT');
    const seen = async () =>
      (
        (await http.get(`/api/v1/public/teachers/${s.slug}/courses/${s.course.id}`).expect(200))
          .body.data as PublicCourse
      ).price;
    expect((await seen())?.giftable).toBeUndefined();
    expect(await checkout(s, student)).toMatchObject({
      state: 'NOT_OFFERED',
      gift: true,
      price: null,
      accounts: [],
    });
    refused(await send(s, student, String(++reference), GIFT), 409, 'PAYMENT_NOT_OFFERED');
    // For themselves nothing changes.
    expect((await checkout(s, student, undefined, false)).state).toBe('OPEN');

    const allow = (giftable: boolean, version: number) =>
      http
        .put(`${api}/courses/${s.course.id}/price`)
        .set(s.headers)
        .send({
          pricePiasters: 100000,
          access: { kind: 'DAYS', days: 120 },
          giftable,
          version,
        })
        .expect(200);
    expect((await allow(true, 1)).body.data.giftable).toBe(true);
    expect((await seen())?.giftable).toBe(true);
    const open = await checkout(s, student);
    expect(open).toMatchObject({ state: 'OPEN', plan: null, latest: null });
    // A gift is paid at once.
    expect(open.price?.installments).toBeUndefined();
    const code = await bought(s, student);
    await allow(false, 2);
    refused(await send(s, student, String(++reference), GIFT), 409, 'PAYMENT_NOT_OFFERED');
    // One already paid for still works.
    ok(await redeem(await signUp('STUDENT'), code), 200);
  });

  it('gives the payer a code, which opens the course once for whoever uses it', async () => {
    const s = await shop();
    const parent = await signUp('PARENT');
    const child = await signUp('STUDENT');
    // A parent pays for a gift, not for a place of their own.
    expect((await checkout(s, parent)).state).toBe('OPEN');
    expect((await checkout(s, parent, undefined, false)).state).toBe('STUDENTS_ONLY');
    refused(await send(s, parent, String(++reference)), 403, 'STUDENT_ACCOUNT_REQUIRED');
    refused(await send(s, s, String(++reference), GIFT), 403, 'GIFT_ACCOUNT_REQUIRED');

    const code = await bought(s, parent);
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(await grants(parent)).toEqual([]);
    expect(await told(parent)).toContainEqual(['GIFT_READY', '/family/payments']);
    const [listed] = await gifts(s);
    expect(listed).toMatchObject({
      buyer: { id: parent.userId },
      target: { kind: 'COURSE', id: s.course.id },
      state: 'READY',
      usedBy: null,
      tail: code.slice(-4),
    });
    expect(JSON.stringify(listed)).not.toContain(code);
    // It is not one of the teacher's own batches.
    expect(ok(await http.get(`${api}/code-batches`).set(s.headers), 200)).toEqual([]);

    // The course cannot be deleted while a gift for it waits to be used.
    refused(
      await http.delete(`${api}/courses/${s.course.id}?version=1`).set(s.headers),
      409,
      'COURSE_HAS_CODES',
    );

    // Days count from the day it is used.
    const result = ok(await redeem(child, code), 200) as RedeemResult;
    expect(result).toMatchObject({
      target: { kind: 'COURSE', id: s.course.id },
      endsOn: inDays(120),
      extended: false,
      items: [],
    });
    expect(await grants(child)).toEqual([inDays(120)]);
    // Sent twice: the same answer, and nothing more.
    expect(ok(await redeem(child, code), 200)).toMatchObject({ endsOn: inDays(120) });
    refused(await redeem(await signUp('STUDENT'), code), 409, 'CODE_USED');

    expect(await told(parent)).toContainEqual(['GIFT_USED', '/family/payments']);
    expect((await mine(parent))[0].gift).toMatchObject({ state: 'USED', code: null });
    expect(await gifts(s)).toEqual([]);
    expect(await gifts(s, 'closed')).toMatchObject([
      { state: 'USED', usedBy: { id: child.userId } },
    ]);
    // The money was counted when the receipt was accepted, not again when the code was used.
    const report = ok(
      await http.get(`${api}/reports/sales?from=${inDays(0)}&to=${inDays(0)}`).set(s.headers),
      200,
    ) as SalesReport;
    expect(JSON.stringify(report)).toContain('100000');
    expect(JSON.stringify(report)).not.toContain('200000');
  });

  it('stands beside what the payer buys for themselves', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    // Both wait at once; one of each kind.
    const own = ok(await send(s, student, String(++reference)), 201) as StudentPayment;
    expect(own.gift).toBeNull();
    const gift = ok(await send(s, student, String(++reference), GIFT), 201) as StudentPayment;
    refused(await send(s, student, String(++reference), GIFT), 409, 'PAYMENT_PENDING');
    expect((await checkout(s, student)).latest?.id).toBe(gift.id);
    expect((await checkout(s, student, undefined, false)).latest?.id).toBe(own.id);
    ok(await approve(s, own), 200);
    ok(await approve(s, gift), 200);
    expect(await grants(student)).toEqual([inDays(120)]);
    // Never in parts.
    refused(
      await send(s, student, String(++reference), {
        ...GIFT,
        installmentNo: '1',
        installmentCount: '3',
        installmentDays: '30',
        pricePiasters: '33400',
      }),
      409,
      'PRICE_CHANGED',
    );
    // Paying a price in parts does not stop them from buying a gift of the same course.
    const other = await signUp('STUDENT');
    const first = ok(
      await send(s, other, String(++reference), {
        installmentNo: '1',
        installmentCount: '3',
        installmentDays: '30',
        pricePiasters: '33400',
      }),
      201,
    ) as StudentPayment;
    ok(await approve(s, first), 200);
    expect(await checkout(s, other)).toMatchObject({
      state: 'OPEN',
      plan: null,
      price: { pricePiasters: 100000 },
    });
    await bought(s, other);
  });

  it('opens everything in a bundle, leaving what already lasts as long', async () => {
    const s = await shop();
    const second = await createCourse(s.headers, 'Physics, term two');
    await publish(second.id);
    const [bundle] = ok(
      await http
        .post(`${api}/bundles`)
        .set(s.headers)
        .send({
          title: 'The whole year',
          description: null,
          items: [
            { kind: 'COURSE', id: s.course.id },
            { kind: 'COURSE', id: second.id },
          ],
          pricePiasters: 150000,
          access: { kind: 'UNTIL_DATE', until: inDays(100) },
          giftable: true,
        }),
      201,
    ) as Bundle[];
    const payer = await signUp('STUDENT');
    const child = await signUp('STUDENT');
    const own = ok(await send(s, child, String(++reference)), 201) as StudentPayment;
    ok(await approve(s, own), 200);

    const target = { kind: 'BUNDLE' as const, id: bundle.id };
    const page = await checkout(s, payer, target);
    expect(page.items).toHaveLength(2);
    const code = await bought(s, payer, {
      kind: 'BUNDLE',
      targetId: bundle.id,
      bundleVersion: String(page.bundleVersion),
      pricePiasters: '150000',
    });
    // Something in it taken down: the code waits.
    await owner.pool.query(`update courses set status = 'DRAFT', publish_at = null where id = $1`, [
      second.id,
    ]);
    refused(await redeem(child, code), 409, 'CODE_NOT_OPEN');
    await publish(second.id);
    refused(
      await http.delete(`${api}/courses/${second.id}?version=1`).set(s.headers),
      409,
      'COURSE_HAS_CODES',
    );

    const result = ok(await redeem(child, code), 200) as RedeemResult;
    expect(result).toMatchObject({
      target,
      extended: false,
      items: [{ id: second.id, endsOn: inDays(100) }],
    });
    // 120 days of the first were already theirs.
    expect(await grants(child)).toEqual([inDays(120), inDays(100)]);
    ok(await redeem(child, code), 200);
    refused(await redeem(payer, code), 409, 'CODE_USED');
  });

  it('can be stopped until it is used, by those who accept receipts', async () => {
    const s = await shop();
    const payer = await signUp('STUDENT');
    const child = await signUp('STUDENT');
    const code = await bought(s, payer);
    const [gift] = await gifts(s);
    const stop = (headers: Record<string, string>, version = gift.version) =>
      http.post(`${api}/gifts/${gift.id}/stop`).set(headers).send({ version });
    // Another teacher does not even see it.
    const other = await shop();
    refused(await stop(other.headers), 404, 'GIFT_NOT_FOUND');
    expect(await gifts(other)).toEqual([]);
    refused(await stop(s.headers, 9), 409, 'VERSION_CONFLICT');
    expect(ok(await stop(s.headers), 200)).toMatchObject({ state: 'STOPPED' });
    refused(await redeem(child, code), 409, 'CODE_DISABLED');
    expect((await mine(payer))[0].gift).toMatchObject({ state: 'STOPPED', code: null });
    expect(await told(payer)).toContainEqual(['GIFT_STOPPED', '/learn/payments']);
    refused(await stop(s.headers, gift.version + 1), 409, 'VERSION_CONFLICT');
  });

  it('is not sold while the plan is full, and a code bought before waits', async () => {
    const s = await shop({ maxStudents: 1 });
    const payer = await signUp('STUDENT');
    const code = await bought(s, payer);
    const own = ok(await send(s, payer, String(++reference)), 201) as StudentPayment;
    ok(await approve(s, own), 200);
    // The payer has the only place, but a gift is for someone new.
    expect((await checkout(s, payer)).state).toBe('UNAVAILABLE');
    expect((await checkout(s, payer, undefined, false)).state).toBe('OPEN');
    refused(await redeem(await signUp('STUDENT'), code), 409, 'TEACHER_UNAVAILABLE');
    expect(ok(await redeem(payer, code), 200)).toMatchObject({ extended: true });
    expect(await grants(payer)).toEqual([inDays(240)]);
  });
});
