import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type CourseDetail,
  type PublicCourse,
  type ReceiptDetail,
  type ReceiptItem,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-transfers-'));

// Payments by transfer over HTTP (M2.3): the owner's accounts, the student's receipt, look-alike
// warnings, accepting and refusing, and who may do what.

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
  id: `transfers-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('payments by transfer', () => {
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
    const identifier = `user${n}.transfers@example.com`;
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
    const plan = `TRANSFERS_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `transfers-teacher-${next()}` })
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

  it("keeps transfer accounts to the owner, and shows open ones' students a way to pay", async () => {
    const s = await shop();
    expect(s.account).toMatchObject({ account: 'hany.k@instapay', active: true, version: 1 });

    const publicPage = async () =>
      (await http.get(`/api/v1/public/teachers/${s.slug}/courses/${s.course.id}`).expect(200)).body
        .data as PublicCourse;
    expect((await publicPage()).transfer).toBe(true);

    // A wrong number, the same one twice, an old version.
    const add = (body: object) =>
      http
        .post(`${api}/transfer-accounts`)
        .set(s.headers)
        .send({ holderName: 'Hany', ...body });
    await add({ method: 'VODAFONE_CASH', account: 'hany@instapay' })
      .expect(400)
      .expect((res) =>
        expect(res.body.errors).toEqual([{ field: 'account', code: 'INVALID_ACCOUNT' }]),
      );
    refused(
      await add({ method: 'INSTAPAY', account: 'hany.k@INSTAPAY' }),
      409,
      'TRANSFER_ACCOUNT_EXISTS',
    );
    const { id, method, account, holderName, active } = s.account;
    const fields = { method, account, holderName, active };
    const put = (body: object) =>
      http
        .put(`${api}/transfer-accounts/${id}`)
        .set(s.headers)
        .send({ ...fields, ...body });
    refused(await put({ version: 9 }), 409, 'VERSION_CONFLICT');

    // An assistant who reviews receipts cannot see or change where the money goes.
    const assistant = await signUp('TEACHER');
    const { rows } = await owner.pool.query<{ id: string }>(
      `insert into workspace_members (workspace_id, user_id) values ($1, $2) returning id`,
      [s.workspaceId, assistant.userId],
    );
    await owner.pool.query(
      `insert into workspace_member_roles (workspace_id, member_id, role_id)
       select $1, $2, id from workspace_roles where workspace_id = $1 and preset_key = 'FINANCE'`,
      [s.workspaceId, rows[0].id],
    );
    const helper = as(assistant.token, s.workspaceId);
    await http.get(`${api}/receipts`).set(helper).expect(200);
    refused(await http.get(`${api}/transfer-accounts`).set(helper), 403, 'PERMISSION_DENIED');
    refused(
      await http.post(`${api}/transfer-accounts`).set(helper).send(fields),
      403,
      'PERMISSION_DENIED',
    );

    // Closed: nobody is offered a transfer.
    const student = await signUp('STUDENT');
    expect((await checkout(s, student)).state).toBe('OPEN');
    await put({ version: 1, active: false }).expect(200);
    expect((await publicPage()).transfer).toBe(false);
    expect(await checkout(s, student)).toMatchObject({ state: 'NOT_OFFERED', accounts: [] });
    // Money already on its way to it is still taken.
    ok(await send(s, student, '700000000001'), 201);
  });

  it('takes a receipt, shows it to its student and reviewer only, and opens the course', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    expect(await checkout(s, student)).toMatchObject({
      state: 'OPEN',
      price: { pricePiasters: 30000, access: { kind: 'DAYS', days: 30 } },
      accounts: [{ id: s.account.id, account: 'hany.k@instapay', holderName: 'Hany Kamal' }],
      latest: null,
    });
    expect((await checkout(s, s)).state).toBe('STUDENTS_ONLY');

    // Checks before anything is kept.
    for (const [change, field, code] of [
      [{ reference: '12' }, 'reference', 'INVALID_REFERENCE'],
      [{ sender: '' }, 'sender', 'REQUIRED'],
      [{ accountId: '' }, 'accountId', 'REQUIRED'],
    ] as const) {
      const res = await send(s, student, '512345678901', change);
      expect(res.status).toBe(400);
      expect(res.body.errors).toContainEqual({ field, code });
    }
    const none = await send(s, student, '512345678901', {}, null);
    expect(none.body.errors).toEqual([{ field: 'receipt', code: 'REQUIRED' }]);
    refused(
      await send(s, student, '512345678901', {}, Buffer.from('%PDF-1.7')),
      422,
      'PHOTO_INVALID',
    );
    refused(
      await send(s, student, '512345678901', {}, Buffer.alloc(5 * 1024 * 1024 + 1)),
      413,
      'PHOTO_TOO_LARGE',
    );
    refused(
      await send(s, student, '512345678901', { pricePiasters: '20000' }),
      409,
      'PRICE_CHANGED',
    );
    refused(await send(s, s, '512345678901'), 403, 'STUDENT_ACCOUNT_REQUIRED');

    const sent = ok(await send(s, student, '5123 4567-8901'), 201) as StudentPayment;
    expect(sent).toMatchObject({
      state: 'PENDING',
      reference: '512345678901',
      pricePiasters: 30000,
      paidTo: 'hany.k@instapay',
      target: { id: s.course.id, title: 'Physics, term one' },
    });
    // Sent twice: the same answer. Another one while it waits: refused.
    expect(ok(await send(s, student, '512345678901'), 201)).toMatchObject({ id: sent.id });
    refused(await send(s, student, '599999999999'), 409, 'PAYMENT_PENDING');

    // A changed price does not change what was sent, and the course is not deleted meanwhile.
    const price = (await http.get(`${api}/courses/${s.course.id}/price`).set(s.headers)).body.data;
    await http
      .put(`${api}/courses/${s.course.id}/price`)
      .set(s.headers)
      .send({ pricePiasters: 50000, access: { kind: 'FOREVER' }, version: price.version })
      .expect(200);
    refused(
      await http.delete(`${api}/courses/${s.course.id}`).set(s.headers),
      409,
      'COURSE_HAS_RECEIPTS',
    );

    const list = ok(await http.get(`${api}/receipts`).set(s.headers), 200) as ReceiptItem[];
    expect(list.map((r) => r.id)).toEqual([sent.id]);
    const detail = ok(
      await http.get(`${api}/receipts/${sent.id}`).set(s.headers),
      200,
    ) as ReceiptDetail;
    expect(detail).toMatchObject({
      pricePiasters: 30000,
      access: { kind: 'DAYS', days: 30 },
      sender: '01012345678',
      matches: [],
      held: null,
      student: { id: student.userId, email: student.email },
    });
    const image = await http.get(detail.imageUrl).expect(200).expect('Content-Type', 'image/jpeg');
    expect((image.body as Buffer).length).toBeGreaterThan(1000);

    // Other people: another student, another teacher.
    const stranger = await signUp('STUDENT');
    const other = await shop();
    refused(
      await http.get(`/api/v1/learn/payments/${sent.id}/image`).set(as(stranger.token)),
      404,
      'PAYMENT_NOT_FOUND',
    );
    refused(
      await http
        .post(`/api/v1/learn/payments/${sent.id}/cancel`)
        .set(as(stranger.token))
        .send({ version: 1 }),
      404,
      'PAYMENT_NOT_FOUND',
    );
    refused(await approve(other, sent), 404, 'PAYMENT_NOT_FOUND');
    ok(await http.get(`/api/v1/learn/payments/${sent.id}/image`).set(as(student.token)), 200);

    // Two reviewers at once: one accepts.
    const answers = await Promise.all([approve(s, sent), approve(s, sent)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(answers.find((a) => a.status === 409)!.body.code).toBe('PAYMENT_REVIEWED');

    const access = ok(
      await http
        .get(`/api/v1/learn/t/${s.slug}/courses/${s.course.id}/access`)
        .set(as(student.token)),
      200,
    );
    expect(access).toEqual({ endsOn: inDays(30) });
    const { rows } = await owner.pool.query(
      `select source, granted_by_user_id from access_grants where workspace_id = $1`,
      [s.workspaceId],
    );
    expect(rows).toEqual([{ source: 'RECEIPT', granted_by_user_id: s.userId }]);

    // The student's list spans teachers; each sees only their own.
    ok(await send(other, student, '800000000001'), 201);
    const mine = ok(
      await http.get('/api/v1/learn/payments').set(as(student.token)),
      200,
    ) as StudentPayment[];
    expect(mine.map((p) => [p.teacher.slug, p.state, p.target.title])).toEqual([
      [other.slug, 'PENDING', 'Physics, term one'],
      [s.slug, 'APPROVED', 'Physics, term one'],
    ]);
    expect(ok(await http.get('/api/v1/learn/payments').set(as(stranger.token)), 200)).toEqual([]);

    // The number was accepted once: nobody uses it again with this teacher.
    refused(
      await send(s, stranger, '512345678901', { pricePiasters: '50000' }),
      409,
      'RECEIPT_REFERENCE_USED',
    );
    const actions = (
      await owner.pool.query<{ action: string }>(
        `select action from audit_logs where workspace_id = $1 and action like 'commerce.payment%'
         order by occurred_at, id`,
        [s.workspaceId],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual(['commerce.payment.submit', 'commerce.payment.approve']);
  });

  it('warns about look-alikes, says why a receipt was refused, and lets the student withdraw', async () => {
    const s = await shop();
    const [a, b, c] = [await signUp('STUDENT'), await signUp('STUDENT'), await signUp('STUDENT')];
    const photo = await picture('123456789012');
    const first = ok(await send(s, a, '123456789012', {}, photo), 201) as StudentPayment;
    // The same picture saved again, under another number; and the same number, another picture.
    const again = await sharp(photo).resize(720).jpeg({ quality: 50 }).toBuffer();
    const copied = ok(await send(s, b, '999888777666', {}, again), 201) as StudentPayment;
    const same = ok(
      await send(s, c, '123456789012', {}, await picture('908172635445')),
      201,
    ) as StudentPayment;
    const detail = async (id: string) =>
      ok(await http.get(`${api}/receipts/${id}`).set(s.headers), 200) as ReceiptDetail;
    expect((await detail(copied.id)).matches.map((m) => [m.id, m.why])).toEqual([
      [first.id, 'IMAGE'],
    ]);
    expect((await detail(first.id)).matches.map((m) => [m.id, m.why])).toEqual([
      [same.id, 'REFERENCE'],
      [copied.id, 'IMAGE'],
    ]);

    // Accepting one closes the number for the other.
    await approve(s, first).expect(200);
    refused(await approve(s, same), 409, 'RECEIPT_REFERENCE_USED');

    const reject = (body: object) =>
      http
        .post(`${api}/receipts/${copied.id}/reject`)
        .set(s.headers)
        .send({ version: 1, ...body });
    await reject({ reason: 'OTHER' })
      .expect(400)
      .expect((res) => expect(res.body.errors).toEqual([{ field: 'note', code: 'REQUIRED' }]));
    await reject({ reason: 'AMOUNT_SHORT', note: 'Send 50 more' }).expect(200);
    expect(await checkout(s, b)).toMatchObject({
      state: 'OPEN',
      latest: { state: 'REJECTED', rejectReason: 'AMOUNT_SHORT', reviewNote: 'Send 50 more' },
    });
    // A new try after a refusal is not flagged against the student's own first one.
    const retry = ok(await send(s, b, '999888777666', {}, again), 201) as StudentPayment;
    expect((await detail(retry.id)).matches.map((m) => m.id)).toEqual([first.id]);

    // Withdrawn: gone from the review list, and it cannot be answered.
    await http
      .post(`/api/v1/learn/payments/${retry.id}/cancel`)
      .set(as(b.token))
      .send({ version: retry.version })
      .expect(204);
    refused(await approve(s, retry), 409, 'PAYMENT_REVIEWED');
    const answered = ok(
      await http.get(`${api}/receipts?state=answered`).set(s.headers),
      200,
    ) as ReceiptItem[];
    expect(answered.map((r) => [r.id, r.state])).toEqual([
      [copied.id, 'REJECTED'],
      [first.id, 'APPROVED'],
    ]);
  });

  it('extends access, and holds the plan’s limit before and after money is sent', async () => {
    const s = await shop(1);
    const [a, b] = [await signUp('STUDENT'), await signUp('STUDENT')];
    const early = ok(await send(s, b, '222222222222'), 201) as StudentPayment;
    await approve(s, ok(await send(s, a, '111111111111'), 201) as StudentPayment).expect(200);

    // Full: a new student is told before paying; a receipt already sent waits for room.
    expect((await checkout(s, await signUp('STUDENT'))).state).toBe('UNAVAILABLE');
    refused(await approve(s, early), 403, 'PLAN_LIMIT_REACHED');
    const summary = ok(await http.get(`${api}/receipts/summary`).set(s.headers), 200);
    expect(summary).toEqual({ pending: 1, students: { used: 1, limit: 1, level: 'AT_LIMIT' } });

    // The student who has a place buys more: days are added after the last one.
    await approve(s, ok(await send(s, a, '333333333333'), 201) as StudentPayment).expect(200);
    const access = ok(
      await http.get(`/api/v1/learn/t/${s.slug}/courses/${s.course.id}/access`).set(as(a.token)),
      200,
    );
    expect(access).toEqual({ endsOn: inDays(60) });
  });

  it('keeps payments behind row-level security', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    ok(await send(s, student, '444444444444'), 201);
    const seen = async (setting: string, value: string) => {
      const client = await appDb.pool.connect();
      try {
        await client.query('begin');
        await client.query(`select set_config($1, $2, true)`, [setting, value]);
        const { rows } = await client.query<{ n: number }>(
          `select count(*)::int as n from payment_requests where reference = '444444444444'`,
        );
        return rows[0].n;
      } finally {
        await client.query('rollback');
        client.release();
      }
    };
    expect(await seen('app.workspace_id', s.workspaceId)).toBe(1);
    expect(await seen('app.user_id', student.userId)).toBe(1);
    expect(await seen('app.user_id', s.userId)).toBe(0);
    expect(await seen('app.workspace_id', (await teacherWorkspace()).workspaceId)).toBe(0);
  });
});
