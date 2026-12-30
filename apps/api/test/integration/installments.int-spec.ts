import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type Bundle,
  type CourseDetail,
  type NotificationItem,
  type PublicCourse,
  type SalesReport,
  type StudentInstallmentPlan,
  type StudentPayment,
  type TeamInstallmentPlan,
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
import { EndingWatch } from '../../src/modules/commerce/application/ending-watch.js';
import { InstallmentWatch } from '../../src/modules/commerce/application/installment-watch.js';
import { InstallmentRepository } from '../../src/modules/commerce/infrastructure/installment.repository.js';
import { AccessRepository } from '../../src/modules/commerce/infrastructure/access.repository.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-installments-'));

// Prices paid in parts over HTTP (M8.3): each part is a transfer receipt; access lasts a few days past
// the day the next one is due, stops by itself when it is late, and goes on once it is accepted.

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
  id: `installments-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('installments', () => {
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
    const identifier = `user${n}.installments@example.com`;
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
    const plan = `INSTALLMENTS_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `installments-teacher-${next()}` })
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
      .send({
        pricePiasters: 100000,
        access: { kind: 'DAYS', days: 120 },
        installments: { count: 3, everyDays: 30 },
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
  ) =>
    ok(
      await http
        .get(`/api/v1/learn/t/${s.slug}/${PART[target.kind]}/${target.id}/checkout`)
        .set(as(student.token)),
      200,
    ) as TransferCheckout;
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  /** 1000 pounds in three: 334, 333, 333. */
  const FIRST = {
    installmentNo: '1',
    installmentCount: '3',
    installmentDays: '30',
    pricePiasters: '33400',
  };
  const part = (no: number) => ({ installmentNo: String(no), pricePiasters: '33300' });
  let reference = 700_000_000_000;
  /** Sends a part and has it accepted. */
  async function paid(s: Shop, student: { token: string }, fields: Record<string, string>) {
    const payment = ok(await send(s, student, String(++reference), fields), 201) as StudentPayment;
    ok(await approve(s, payment), 200);
    return payment;
  }
  const plans = async (s: Shop, state = 'active') =>
    ok(
      await http.get(`${api}/installments?state=${state}`).set(s.headers),
      200,
    ) as TeamInstallmentPlan[];
  const ends = async (student: { userId: string }) =>
    (
      await owner.pool.query<{ ends: string | null }>(
        `select ends_on::text as ends from access_grants
         where student_user_id = $1 and revoked_at is null order by id`,
        [student.userId],
      )
    ).rows.map((r) => r.ends);
  /** Lets days go by for the student: everything written so far moves back. */
  async function pass(student: { userId: string }, days: number) {
    await owner.pool.query(
      `update access_grants set ends_on = ends_on - $2::int where student_user_id = $1`,
      [student.userId, days],
    );
    await owner.pool.query(
      `update installments set due_on = due_on - $2::int
       where plan_id in (select id from installment_plans where student_user_id = $1)`,
      [student.userId, days],
    );
    await owner.pool.query(
      `update installment_plan_items set ends_on = ends_on - $2::int
       where plan_id in (select id from installment_plans where student_user_id = $1)`,
      [student.userId, days],
    );
  }
  const told = async (student: { token: string }) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(student.token)).expect(200)).body
        .data as NotificationItem[]
    ).filter((n) => ['INSTALLMENT_DUE', 'INSTALLMENT_LATE', 'ACCESS_ENDING'].includes(n.kind));
  async function watch() {
    const args = [app.get(DatabaseService), app.get(InstallmentRepository), app.get(Notifier)];
    await new InstallmentWatch(...(args as ConstructorParameters<typeof InstallmentWatch>)).run();
    await new EndingWatch(
      app.get(DatabaseService),
      app.get(AccessRepository),
      app.get(Notifier),
    ).run();
  }

  it('opens with the first part and lasts to the end once all are paid', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    const page = (
      await http.get(`/api/v1/public/teachers/${s.slug}/courses/${s.course.id}`).expect(200)
    ).body.data as PublicCourse;
    const offer = { count: 3, everyDays: 30, amounts: [33400, 33300, 33300] };
    expect(page.price?.installments).toEqual(offer);
    const before = await checkout(s, student);
    expect(before).toMatchObject({ state: 'OPEN', plan: null, price: { installments: offer } });

    const first = await paid(s, student, FIRST);
    expect(first).toMatchObject({ installment: { no: 1, count: 3 }, pricePiasters: 33400 });
    // Open until three days after the second part is due.
    expect(await ends(student)).toEqual([inDays(33)]);
    const now = await checkout(s, student);
    expect(now).toMatchObject({
      state: 'OPEN',
      price: { pricePiasters: 33300 },
      coupons: false,
      plan: {
        state: 'ACTIVE',
        late: false,
        paused: false,
        next: { no: 2, dueOn: inDays(30) },
        stopsOn: inDays(33),
      },
    });
    expect(now.price?.installments).toBeUndefined();

    // Paid early: the third part keeps its day.
    await paid(s, student, part(2));
    expect(await ends(student)).toEqual([inDays(63)]);
    await paid(s, student, part(3));
    expect(await ends(student)).toEqual([inDays(120)]);
    expect(await plans(s)).toEqual([]);
    expect(await plans(s, 'closed')).toMatchObject([
      { state: 'DONE', next: null, student: { id: student.userId } },
    ]);
    // Done: buying again is a new purchase, and each part is money of its own in the report.
    expect(await checkout(s, student)).toMatchObject({ plan: null, state: 'OPEN' });
    const report = ok(
      await http.get(`${api}/reports/sales?from=${inDays(0)}&to=${inDays(0)}`).set(s.headers),
      200,
    ) as SalesReport;
    expect(JSON.stringify(report)).toContain('100000');
  });

  it('stops by itself when a part is late and goes on once it is accepted', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    await paid(s, student, FIRST);
    await pass(student, 33);
    expect(await ends(student)).toEqual([inDays(0)]);
    expect((await plans(s))[0]).toMatchObject({ late: true, paused: false });
    await pass(student, 7);
    expect((await plans(s))[0]).toMatchObject({ late: true, paused: true });
    const library = async () =>
      ok(await http.get('/api/v1/learn/library').set(as(student.token)), 200);
    const closed = JSON.stringify(await library());

    // Paid ten days late: the third is due 20 days from now, as it always was.
    const payment = ok(await send(s, student, String(++reference), part(2)), 201) as StudentPayment;
    expect((await plans(s))[0].waiting).toBe(true);
    ok(await approve(s, payment), 200);
    expect(await ends(student)).toContain(inDays(23));
    expect((await plans(s))[0]).toMatchObject({ late: false, paused: false, next: { no: 3 } });
    expect(JSON.stringify(await library())).not.toBe(closed);

    // So late that the third's day has passed too: it still opens for a few days.
    await pass(student, 60);
    await paid(s, student, part(3));
    expect(await ends(student)).toContain(inDays(20));
  });

  it('keeps to the terms agreed and refuses what does not match them', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    for (const wrong of [
      { ...FIRST, installmentNo: '2' },
      { ...FIRST, installmentCount: '4' },
      { ...FIRST, installmentDays: '20' },
      { ...FIRST, pricePiasters: '100000' },
      { pricePiasters: '33400' },
    ]) {
      refused(await send(s, student, String(++reference), wrong), 409, 'PRICE_CHANGED');
    }
    // The parts have to fit in the access they pay for.
    const set = (body: object) =>
      http.put(`${api}/courses/${s.course.id}/price`).set(s.headers).send(body);
    const long = { pricePiasters: 50000, access: { kind: 'DAYS', days: 60 }, version: 1 };
    const res = await set({ ...long, installments: { count: 3, everyDays: 30 } });
    expect(res.body).toMatchObject({
      status: 400,
      errors: [{ field: 'installments.everyDays', code: 'TOO_HIGH' }],
    });

    await paid(s, student, FIRST);
    // The teacher asks another price of new students, then sells it no more.
    expect(ok(await set(long), 200)).toMatchObject({ installments: null, version: 2 });
    await http.delete(`${api}/courses/${s.course.id}/price?version=2`).set(s.headers).expect(200);
    expect(await checkout(s, student)).toMatchObject({
      state: 'OPEN',
      price: { pricePiasters: 33300 },
    });
    // Not all at once, nor a part out of turn.
    refused(await send(s, student, String(++reference)), 409, 'PRICE_CHANGED');
    refused(await send(s, student, String(++reference), part(3)), 409, 'PRICE_CHANGED');
    await paid(s, student, part(2));
    expect(await ends(student)).toEqual([inDays(63)]);
  });

  it('opens a whole bundle, and counts it as one sale', async () => {
    const s = await shop();
    const second = await priced(s.headers);
    await publish(second.id);
    const [bundle] = ok(
      await http
        .post(`${api}/bundles`)
        .set(s.headers)
        .send({
          title: 'Physics, the whole year',
          description: null,
          items: [s.course, second].map(({ id }) => ({ kind: 'COURSE', id })),
          pricePiasters: 100000,
          access: { kind: 'UNTIL_DATE', until: inDays(80) },
          installments: { count: 3, everyDays: 30 },
        }),
      201,
    ) as Bundle[];
    expect(bundle.installments).toEqual({ count: 3, everyDays: 30 });
    const student = await signUp('STUDENT');
    const whole = { kind: 'BUNDLE', targetId: bundle.id, bundleVersion: '1' };
    await paid(s, student, { ...FIRST, ...whole });
    expect(await ends(student)).toEqual([inDays(33), inDays(33)]);
    await paid(s, student, { ...part(2), ...whole });
    expect(await ends(student)).toEqual([inDays(63), inDays(63)]);
    await paid(s, student, { ...part(3), ...whole });
    expect(await ends(student)).toEqual([inDays(80), inDays(80)]);
    const [after] = ok(await http.get(`${api}/bundles`).set(s.headers), 200) as Bundle[];
    expect(after.sold).toBe(1);
  });

  it('is given more time or stopped by the team', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    await paid(s, student, FIRST);
    await pass(student, 40);
    const [plan] = await plans(s);
    const act = (what: string, body: object, headers = s.headers) =>
      http.post(`${api}/installments/${plan.id}/${what}`).set(headers).send(body);
    const { version } = plan;
    expect((await act('postpone', { dueOn: inDays(-1), version })).body).toMatchObject({
      errors: [{ field: 'dueOn', code: 'PAST' }],
    });
    // The access bought ends in 80 days.
    expect((await act('postpone', { dueOn: inDays(81), version })).body).toMatchObject({
      errors: [{ field: 'dueOn', code: 'TOO_HIGH' }],
    });
    const moved = ok(await act('postpone', { dueOn: inDays(5), version }), 200);
    expect(moved).toMatchObject({
      late: false,
      paused: false,
      parts: [{}, { dueOn: inDays(5) }, { dueOn: inDays(35) }],
    });
    expect(await ends(student)).toContain(inDays(8));
    refused(await act('cancel', { version }), 409, 'VERSION_CONFLICT');

    // Another teacher sees none of it, nor may the student act.
    const other = await teacherWorkspace();
    refused(
      await act('cancel', { version: version + 1 }, other.headers),
      404,
      'INSTALLMENT_PLAN_NOT_FOUND',
    );
    expect(ok(await http.get(`${api}/installments`).set(other.headers), 200)).toEqual([]);
    expect(
      (await act('cancel', { version: version + 1 }, as(student.token, s.workspaceId))).status,
    ).toBe(404);

    // Not while a receipt waits.
    const waiting = ok(await send(s, student, String(++reference), part(2)), 201) as StudentPayment;
    refused(await act('cancel', { version: version + 1 }), 409, 'INSTALLMENT_RECEIPT_WAITING');
    await http
      .post(`/api/v1/learn/payments/${waiting.id}/cancel`)
      .set(as(student.token))
      .send({ version: waiting.version })
      .expect(204);
    expect(ok(await act('cancel', { version: version + 1 }), 200)).toMatchObject({
      state: 'CANCELLED',
    });
    // What is open stays until its day, and the course can be bought anew.
    expect(await ends(student)).toContain(inDays(8));
    expect(await checkout(s, student)).toMatchObject({
      plan: null,
      price: { pricePiasters: 100000 },
    });
    await paid(s, student, FIRST);
    expect(await plans(s)).toHaveLength(1);
  });

  it('shows the student their plans and reminds them once', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    await paid(s, student, FIRST);
    const mine = async () =>
      ok(
        await http.get('/api/v1/learn/installments').set(as(student.token)),
        200,
      ) as StudentInstallmentPlan[];
    expect(await mine()).toMatchObject([
      { teacher: { slug: s.slug }, target: { id: s.course.id, title: s.course.title } },
    ]);
    const stranger = await signUp('STUDENT');
    expect(ok(await http.get('/api/v1/learn/installments').set(as(stranger.token)), 200)).toEqual(
      [],
    );

    await watch();
    expect(await told(student)).toEqual([]);
    await pass(student, 28);
    await watch();
    await watch();
    expect(await told(student)).toMatchObject([
      {
        kind: 'INSTALLMENT_DUE',
        params: { part: 2, parts: 3, pounds: 333, endsOn: inDays(2) },
        link: `/learn/pay/${s.slug}/c/${s.course.id}`,
      },
    ]);
    // The day after it was due; the usual "access is ending" never joins in.
    await pass(student, 3);
    await watch();
    await watch();
    expect((await told(student)).map((n) => n.kind).sort()).toEqual([
      'INSTALLMENT_DUE',
      'INSTALLMENT_LATE',
    ]);
    // Everything bought is over: nothing is owed any more.
    await pass(student, 120);
    expect(await mine()).toEqual([]);
    expect(await checkout(s, student)).toMatchObject({ plan: null, state: 'OPEN' });
  });
});
