import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type Coupon,
  type CourseDetail,
  type CouponQuote,
  type NotificationItem,
  type ReferralBoard,
  type StudentInvite,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-referrals-'));

// Referrals over HTTP (M8.5): off until the teacher turns them on; a friend who came with a student's
// link pays for the first time, and the student gets a coupon nobody else can use.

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
  id: `referrals-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('referrals', () => {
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
    const identifier = `user${n}.referrals@example.com`;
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
    const plan = `REFERRALS_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `referrals-teacher-${next()}` })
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
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  let reference = 810_000_000_000;
  const told = async (who: { token: string }) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(who.token)).expect(200)).body
        .data as NotificationItem[]
    ).map((n) => [n.kind, n.link]);

  const PROGRAM = {
    active: true,
    discount: { kind: 'PERCENT', percent: 20 },
    couponDays: 30,
    maxRewards: null as number | null,
    version: 0,
  };
  const save = (s: Shop, change: Partial<typeof PROGRAM> = {}) =>
    http
      .put(`${api}/referrals/program`)
      .set(s.headers)
      .send({ ...PROGRAM, ...change });
  const board = async (s: Shop) =>
    ok(await http.get(`${api}/referrals`).set(s.headers), 200) as ReferralBoard;
  const invites = async (who: { token: string }) =>
    ok(await http.get('/api/v1/learn/invites').set(as(who.token)), 200) as StudentInvite[];
  /** Pays for the course and has it accepted. */
  async function buys(s: Shop, who: { token: string }, fields: Record<string, string> = {}) {
    const sent = ok(await send(s, who, String(++reference), fields), 201) as StudentPayment;
    ok(await approve(s, sent), 200);
  }
  /** A student of the teacher, and the code in their link. */
  async function member(s: Shop) {
    const student = await signUp('STUDENT');
    await buys(s, student);
    return { ...student, code: (await invites(student))[0]?.offer?.code ?? '' };
  }
  const tries = (s: Shop, who: { token: string }, code: string, courseId = s.course.id) =>
    http
      .post(`/api/v1/learn/t/${s.slug}/coupon`)
      .set(as(who.token))
      .send({ target: { kind: 'COURSE', id: courseId }, code });

  it('is off until the teacher turns it on, for their own students', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    await buys(s, student);
    expect(await board(s)).toEqual({ program: null, items: [] });
    expect(await invites(student)).toEqual([]);

    expect((ok(await save(s), 200) as ReferralBoard).program).toEqual({ ...PROGRAM, version: 1 });
    refused(await save(s), 409, 'VERSION_CONFLICT');
    refused(await save(s, { version: 1, couponDays: 3 }), 400, 'VALIDATION_FAILED');
    const [mine] = await invites(student);
    expect(mine).toMatchObject({
      teacher: { slug: s.slug },
      offer: { discount: PROGRAM.discount, couponDays: 30, left: null },
      joined: 0,
      waiting: 0,
      coupons: [],
    });
    expect(mine.offer!.code).toMatch(/^[A-Z0-9]{8}$/);
    // The same link every time.
    expect((await invites(student))[0].offer!.code).toBe(mine.offer!.code);
    expect(await invites(await signUp('STUDENT'))).toEqual([]);

    // Off again: no link, and a friend who comes with the old one earns nothing.
    ok(await save(s, { active: false, version: 1 }), 200);
    expect(await invites(student)).toEqual([]);
    await buys(s, await signUp('STUDENT'), { referral: mine.offer!.code });
    expect((await board(s)).items).toEqual([]);

    // Students and other teachers have no say in it.
    const other = await shop();
    expect((await board(other)).program).toBeNull();
    expect((await http.get(`${api}/referrals`).set(as(student.token, s.workspaceId))).status).toBe(
      404,
    );
  });

  it('gives the inviter a coupon of their own when the first receipt is accepted', async () => {
    const s = await shop();
    ok(await save(s), 200);
    const inviter = await member(s);
    const friend = await signUp('STUDENT');

    const sent = ok(
      await send(s, friend, String(++reference), { referral: inviter.code.toLowerCase() }),
      201,
    ) as StudentPayment;
    expect((await invites(inviter))[0]).toMatchObject({ joined: 0, waiting: 1, coupons: [] });
    expect((await board(s)).items).toMatchObject([
      { inviter: { id: inviter.userId }, friend: { id: friend.userId }, state: 'WAITING' },
    ]);
    // Refused, then sent again without the link: the invitation still stands.
    ok(
      await http
        .post(`${api}/receipts/${sent.id}/reject`)
        .set(s.headers)
        .send({ version: sent.version, reason: 'UNCLEAR' }),
      200,
    );
    expect((await board(s)).items[0].state).toBe('WAITING');
    // What was promised then is what is given, though the teacher has changed it and turned it off.
    ok(
      await save(s, { version: 1, active: false, discount: { kind: 'PERCENT', percent: 5 } }),
      200,
    );
    await buys(s, friend);

    const [mine] = await invites(inviter);
    expect(mine).toMatchObject({
      offer: null,
      joined: 1,
      waiting: 0,
      coupons: [{ discount: PROGRAM.discount, expiresOn: inDays(30), state: 'READY' }],
    });
    // Friends are never named to the inviter.
    expect(JSON.stringify(mine)).not.toContain(friend.userId);
    expect(await told(inviter)).toContainEqual(['REFERRAL_REWARD', '/learn/invites']);
    expect((await board(s)).items).toMatchObject([{ state: 'READY', expiresOn: inDays(30) }]);
    // Among what the team made, it does not show.
    expect(ok(await http.get(`${api}/coupons`).set(s.headers), 200) as Coupon[]).toEqual([]);

    const { code } = mine.coupons[0];
    const second = await priced(s.headers, false);
    await publish(second.id);
    refused(await tries(s, friend, code, second.id), 404, 'COUPON_NOT_FOUND');
    const offered = async (who: { token: string }) =>
      (
        ok(
          await http
            .get(`/api/v1/learn/t/${s.slug}/courses/${second.id}/checkout`)
            .set(as(who.token)),
          200,
        ) as TransferCheckout
      ).coupons;
    expect([await offered(inviter), await offered(friend)]).toEqual([true, false]);
    const quote = ok(await tries(s, inviter, code, second.id), 200) as CouponQuote;
    expect(quote).toMatchObject({ pricePiasters: 80000, discountPiasters: 20000 });
    await buys(s, inviter, { targetId: second.id, coupon: code, pricePiasters: '80000' });
    expect((await invites(inviter))[0].coupons[0].state).toBe('USED');
    refused(await tries(s, inviter, code), 409, 'COUPON_ALREADY_USED');

    // Only the first receipt counts.
    await buys(s, friend, { targetId: second.id, referral: inviter.code });
    expect((await board(s)).items).toHaveLength(1);
  });

  it('counts only people new to the teacher, and never a gift', async () => {
    const s = await shop();
    ok(await save(s), 200);
    const inviter = await member(s);
    const second = await priced(s.headers, true);
    await publish(second.id);
    const already = await member(s);
    const more = { targetId: second.id };
    await buys(s, already, { ...more, referral: inviter.code });
    await buys(s, inviter, { ...more, referral: inviter.code });
    await buys(s, await signUp('STUDENT'), { ...more, referral: inviter.code, gift: 'true' });
    await buys(s, await signUp('STUDENT'), { ...more, referral: 'ZZZZZZZZ' });
    // Nonsense in the link never stops a receipt.
    await buys(s, await signUp('STUDENT'), { ...more, referral: "x' or 1=1" });
    // One teacher's link says nothing to another.
    const other = await shop();
    ok(await save(other), 200);
    await buys(other, await signUp('STUDENT'), { referral: inviter.code });
    expect([...(await board(s)).items, ...(await board(other)).items]).toEqual([]);

    // The first link a friend came with is the one that counts.
    const friend = await signUp('STUDENT');
    const first = ok(
      await send(s, friend, String(++reference), { referral: already.code }),
      201,
    ) as StudentPayment;
    await buys(s, friend, { ...more, referral: inviter.code });
    ok(await approve(s, first), 200);
    expect((await board(s)).items).toMatchObject([
      { inviter: { id: already.userId }, state: 'READY' },
    ]);
  });

  it('keeps to the limit, and a coupon not used yet can be stopped', async () => {
    const s = await shop();
    ok(
      await save(s, { maxRewards: 1, discount: { kind: 'AMOUNT', amountPiasters: 5000 } as never }),
      200,
    );
    const inviter = await member(s);
    expect((await invites(inviter))[0].offer!.left).toBe(1);
    await buys(s, await signUp('STUDENT'), { referral: inviter.code });
    await buys(s, await signUp('STUDENT'), { referral: inviter.code });
    const [last, firstOne] = (await board(s)).items;
    expect([firstOne.state, last.state]).toEqual(['READY', 'NO_REWARD']);
    const [mine] = await invites(inviter);
    expect(mine).toMatchObject({ offer: { left: 0 }, joined: 2 });
    expect(mine.coupons).toHaveLength(1);

    const stop = (of: Shop, id: string) =>
      http.post(`${api}/referrals/${id}/stop`).set(of.headers).send({});
    refused(await stop(await shop(), firstOne.id), 404, 'REFERRAL_NOT_FOUND');
    refused(await stop(s, last.id), 404, 'REFERRAL_NOT_FOUND');
    expect((ok(await stop(s, firstOne.id), 200) as ReferralBoard).items[1].state).toBe('STOPPED');
    refused(await stop(s, firstOne.id), 409, 'VERSION_CONFLICT');
    expect((await invites(inviter))[0].coupons[0].state).toBe('STOPPED');
    const second = await priced(s.headers, false);
    await publish(second.id);
    refused(await tries(s, inviter, mine.coupons[0].code, second.id), 409, 'COUPON_NOT_FOUND');
    // It is not one of the team's coupons, to be opened again there.
    const { rows } = await owner.pool.query<{ id: string }>(
      'select id from coupons where owner_user_id = $1',
      [inviter.userId],
    );
    refused(
      await http
        .put(`${api}/coupons/${rows[0].id}`)
        .set(s.headers)
        .send({ maxUses: null, expiresOn: null, active: true, version: 2 }),
      404,
      'COUPON_NOT_FOUND',
    );
  });
});
