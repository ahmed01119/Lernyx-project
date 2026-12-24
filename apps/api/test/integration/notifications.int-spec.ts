import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cairoToday,
  type CourseDetail,
  type NotificationPage,
  type TransferAccount,
} from '@edu/shared';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AccessRepository } from '../../src/modules/commerce/infrastructure/access.repository.js';
import { AccessLookup } from '../../src/modules/commerce/application/access-lookup.js';
import { EndingWatch } from '../../src/modules/commerce/application/ending-watch.js';
import { EXAM_ITEMS } from '../../src/modules/content/application/exam-items.port.js';
import { ReleaseWatch } from '../../src/modules/content/application/release-watch.js';
import { ReleaseRepository } from '../../src/modules/content/infrastructure/release.repository.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-notices-'));

// In-app notifications (M4.2, D91): written with the change they tell about, folded while unread,
// sent once by the worker's watches, and kept to their person.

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
  id: `notices-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('notifications', () => {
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
    const identifier = `user${n}.notices@example.com`;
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
    const plan = `NOTICES_${maxStudents}`;
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `notices-teacher-${next()}` })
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
  const approve = (s: Shop, p: { id: string; version: number }) =>
    http.post(`${api}/receipts/${p.id}/approve`).set(s.headers).send({ version: p.version });

  const bell = async (token: string) =>
    (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
      .body as NotificationPage;
  const only = async (token: string, kind: string) =>
    (await bell(token)).data.filter((n) => n.kind === kind);
  const slugOf = async (workspaceId: string) =>
    (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        workspaceId,
      ])
    ).rows[0].slug;

  function watches() {
    const database = app.get(DatabaseService);
    const notifier = app.get(Notifier, { strict: false });
    return {
      releases: new ReleaseWatch(
        database,
        new ReleaseRepository(),
        app.get(AccessLookup, { strict: false }),
        notifier,
        app.get(EXAM_ITEMS, { strict: false }),
      ),
      endings: new EndingWatch(database, app.get(AccessRepository, { strict: false }), notifier),
    };
  }

  it('tells the team about receipts, folded while unread, and the student about the answer', async () => {
    const s = await shop();
    const [first, second, third] = [
      await signUp('STUDENT'),
      await signUp('STUDENT'),
      await signUp('STUDENT'),
    ];
    const one = ok(await send(s, first, '512345678901'), 201) as { id: string; version: number };
    const waiting = await only(s.token, 'RECEIPTS_WAITING');
    expect(waiting).toEqual([
      expect.objectContaining({
        count: 1,
        read: false,
        link: `/w/${s.slug}/receipts`,
        params: { workspace: 'Physics with Mr. Hany' },
      }),
    ]);
    const two = ok(await send(s, second, '612345678902'), 201) as { id: string; version: number };
    const folded = await bell(s.token);
    expect(folded.data.map((n) => [n.kind, n.count])).toEqual([['RECEIPTS_WAITING', 2]]);
    expect(folded.unread).toBe(1);

    ok(await approve(s, one), 200);
    expect(await only(first.token, 'RECEIPT_APPROVED')).toEqual([
      expect.objectContaining({
        link: `/t/${s.slug}/c/${s.course.id}`,
        params: expect.objectContaining({ title: 'Physics, term one' }),
      }),
    ]);
    ok(
      await http
        .post(`${api}/receipts/${two.id}/reject`)
        .set(s.headers)
        .send({ version: two.version, reason: 'UNCLEAR' }),
      200,
    );
    expect(await only(second.token, 'RECEIPT_REJECTED')).toEqual([
      expect.objectContaining({
        link: '/learn/payments',
        params: expect.objectContaining({ reason: 'UNCLEAR' }),
      }),
    ]);

    // Read: the next receipt starts a new one.
    const read = await http
      .post('/api/v1/me/notifications/read')
      .set(as(s.token))
      .send({})
      .expect(200);
    expect(read.body.data.unread).toBe(0);
    ok(await send(s, third, '712345678903'), 201);
    const after = await only(s.token, 'RECEIPTS_WAITING');
    expect(after.map((n) => [n.count, n.read])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(
      (await http.get('/api/v1/me/notifications/unread').set(as(s.token))).body.data.unread,
    ).toBe(1);
  });

  it('tells holders about items once they show, folded per course, and endings once', async () => {
    const teacher = await teacherWorkspace();
    const slug = await slugOf(teacher.workspaceId);
    const course = await createCourse(teacher.headers);
    let detail = (
      await http
        .post(`${api}/courses/${course.id}/units`)
        .set(teacher.headers)
        .send({ title: 'Motion' })
        .expect(201)
    ).body.data as CourseDetail;
    const unitId = detail.units[0].id;
    const add = async (title: string, kind?: string) => {
      detail = (
        await http
          .post(`${api}/courses/${course.id}/lessons`)
          .set(teacher.headers)
          .send({ unitId, title, ...(kind ? { kind } : {}) })
          .expect(201)
      ).body.data as CourseDetail;
      return detail.units[0].lessons.at(-1)!;
    };
    await add('Speed');
    await add('Velocity');
    const student = await signUp('STUDENT');
    await http
      .post(`${api}/access`)
      .set(teacher.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: course.id },
        endsOn: inDays(2),
      })
      .expect(201);
    expect(await only(student.token, 'ACCESS_GRANTED')).toEqual([
      expect.objectContaining({ link: `/t/${slug}/c/${course.id}` }),
    ]);

    const { releases, endings } = watches();
    // A draft course tells nobody.
    await releases.run();
    expect(await only(student.token, 'CONTENT_RELEASED')).toEqual([]);

    await publish(course.id);
    await releases.run();
    await releases.run();
    const released = await only(student.token, 'CONTENT_RELEASED');
    expect(released).toEqual([
      expect.objectContaining({
        count: 2,
        link: `/t/${slug}/c/${course.id}`,
        params: expect.objectContaining({ course: 'Physics, term one', title: 'Velocity' }),
      }),
    ]);

    // A scheduled lesson waits for its time; an exam without questions waits for questions.
    const later = await add('Acceleration');
    await owner.pool.query(
      `update lessons set visibility = 'SCHEDULED', release_at = now() + interval '1 hour' where id = $1`,
      [later.id],
    );
    await add('Quiz', 'EXAM');
    await releases.run();
    expect((await only(student.token, 'CONTENT_RELEASED'))[0].count).toBe(2);
    await owner.pool.query(
      `update lessons set release_at = now() - interval '1 minute' where id = $1`,
      [later.id],
    );
    await releases.run();
    expect((await only(student.token, 'CONTENT_RELEASED'))[0]).toMatchObject({
      count: 3,
      params: { title: 'Acceleration' },
    });

    // The last day is two days away: told once, however often the watch runs.
    await endings.run();
    await endings.run();
    expect(await only(student.token, 'ACCESS_ENDING')).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ endsOn: inDays(2) }) }),
    ]);
    await http.post('/api/v1/me/notifications/read').set(as(student.token)).send({}).expect(200);
    await endings.run();
    expect(await only(student.token, 'ACCESS_ENDING')).toHaveLength(1);
  });

  it('keeps each person’s notifications to themselves', async () => {
    const s = await shop();
    const student = await signUp('STUDENT');
    ok(await send(s, student, '812345678904'), 201);
    const [mine] = (await bell(s.token)).data;

    const other = await signUp('STUDENT');
    expect((await bell(other.token)).data).toEqual([]);
    await http
      .post('/api/v1/me/notifications/read')
      .set(as(other.token))
      .send({ ids: [mine.id] })
      .expect(200);
    expect((await bell(s.token)).unread).toBe(1);

    // Row-level security: the API's own role sees no one else's rows without a scope.
    const { rows } = await appDb.pool.query(`select count(*)::int as n from notifications`);
    expect(rows[0].n).toBe(0);

    // An existing account invited to the team hears about it in the app.
    await http
      .post(`${api}/invitations`)
      .set(s.headers)
      .send({ email: other.email, roleIds: [], extraPermissions: ['students.view'] })
      .expect(201);
    expect(await only(other.token, 'INVITATION')).toEqual([
      expect.objectContaining({
        link: '/invitations',
        params: expect.objectContaining({ workspace: 'Physics with Mr. Hany' }),
      }),
    ]);
  });
});
