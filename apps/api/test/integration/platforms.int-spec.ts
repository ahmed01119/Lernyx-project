import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AdminPlatform,
  CourseDetail,
  LibraryItem,
  OwnPlatform,
  PlatformBrand,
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
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-platforms-'));

// A teacher's own platform over HTTP (M2.5a): plan, logo, request, addresses, the Super Admin.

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
  id: `platform-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('own platforms', () => {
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
    const identifier = `user${n}.platform@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `Mona Student${n}`,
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
  async function teacherWorkspace(plan = 'PLAT_TEAM') {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `plat-teacher-${next()}` })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    await owner.pool.query(
      `insert into platform_plans (code, name_ar, name_en) values ($1, 'فريق', 'Team')
       on conflict (code) do nothing`,
      [plan],
    );
    // Only PLAT_TEAM includes an own platform.
    await owner.pool.query(
      `insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants, own_platform)
       select id, 1, 1000, 100, 50, $2 from platform_plans where code = $1
       on conflict do nothing`,
      [plan, plan === 'PLAT_TEAM'],
    );
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = $2`,
      [workspaceId, plan],
    );
    await app.get(RedisService).client.flushall();
    return {
      headers: as(teacher.token, workspaceId),
      workspaceId,
      token: teacher.token,
      userId: teacher.userId,
    };
  }

  const base = '/api/v1/workspace/own-platform';
  const logo = (width: number, height: number) =>
    sharp({
      create: { width, height, channels: 4, background: { r: 200, g: 30, b: 40, alpha: 1 } },
    })
      .png()
      .toBuffer();
  const mine = async (t: { headers: Record<string, string> }) =>
    (await http.get(base).set(t.headers).expect(200)).body.data as OwnPlatform;
  const send = (t: { headers: Record<string, string> }, body: object) =>
    http.put(base).set(t.headers).send(body);
  const upload = (t: { headers: Record<string, string> }, bytes: Buffer) =>
    http.put(`${base}/logo`).set(t.headers).set('Content-Type', 'image/png').send(bytes);

  async function signedInAdmin() {
    const admin = await signUp('STUDENT');
    const { secret } = await createPlatformAdmin(
      appDb.db,
      admin.email,
      'integration-test-data-key-0123456789',
    );
    await http
      .post('/api/v1/admin/session/verify')
      .set(as(admin.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    return as(admin.token);
  }

  it('asks only within the plan, with a square logo and a free address', async () => {
    const small = await teacherWorkspace('PLAT_SMALL');
    const none = await mine(small);
    expect(none).toMatchObject({ allowed: false, state: 'NONE', version: 0 });
    expect(none.suggested.address).toMatch(/^plat-teacher-\d+$/);
    expect((await upload(small, await logo(400, 400)).expect(403)).body.code).toBe(
      'PLATFORM_NOT_ALLOWED',
    );

    const t = await teacherWorkspace();
    const other = await teacherWorkspace();
    const form = { version: 0, name: 'منصة أ. هاني', address: 'hany-physics', color: 'blue' };
    expect((await send(t, form).expect(422)).body.code).toBe('PLATFORM_LOGO_NEEDED');
    expect((await upload(t, await logo(600, 300)).expect(422)).body.code).toBe(
      'PLATFORM_LOGO_INVALID',
    );
    const withLogo = (await upload(t, await logo(700, 700)).expect(200)).body.data as OwnPlatform;
    expect(withLogo.logoUrl).toMatch(/\.png$/);
    expect(withLogo.state).toBe('NONE');

    // Reserved words, another teacher's page address: refused.
    await send(t, { ...form, version: withLogo.version, address: 'admin' }).expect(400);
    const taken = await send(t, {
      ...form,
      version: withLogo.version,
      address: none.suggested.address,
    }).expect(409);
    expect(taken.body.code).toBe('PLATFORM_ADDRESS_TAKEN');
    const check = await http
      .get(`${base}/address`)
      .query({ address: none.suggested.address })
      .set(t.headers)
      .expect(200);
    expect(check.body.data).toMatchObject({ available: false, reason: 'TAKEN' });

    const asked = (await send(t, { ...form, version: withLogo.version }).expect(200)).body
      .data as OwnPlatform;
    expect(asked).toMatchObject({
      state: 'PENDING',
      color: 'blue',
      live: null,
      request: { name: 'منصة أ. هاني', address: 'hany-physics', state: 'PENDING' },
    });
    // Held while waiting: nobody else can ask for it.
    await upload(other, await logo(300, 300)).expect(200);
    const otherTry = await send(other, { ...form, version: (await mine(other)).version });
    expect(otherTry.status).toBe(409);
    // Another teacher cannot open it.
    await http.get(base).set(as(other.token, t.workspaceId)).expect(404);
  });

  it('goes live when approved; later changes wait, old addresses forward', async () => {
    const t = await teacherWorkspace();
    const other = await teacherWorkspace();
    // After the workspaces: making one clears Redis, where the admin check is kept.
    const admin = await signedInAdmin();
    await upload(t, await logo(512, 512)).expect(200);
    await send(t, {
      version: (await mine(t)).version,
      name: 'Hany',
      address: 'hany-one',
      color: 'teal',
    }).expect(200);

    await http.get('/api/v1/admin/platforms').set(t.headers).expect(404);
    const waiting = (await http.get('/api/v1/admin/platforms').set(admin).expect(200)).body
      .data as AdminPlatform[];
    const item = waiting.find((w) => w.workspace.id === t.workspaceId)!;
    expect(item).toMatchObject({ allowed: true, state: 'PENDING', color: 'teal' });
    expect(
      (await http.get('/api/v1/admin/platforms/summary').set(admin).expect(200)).body.data.waiting,
    ).toBeGreaterThanOrEqual(1);
    const decide = (body: object) =>
      http.post(`/api/v1/admin/platforms/${t.workspaceId}/decide`).set(admin).send(body);

    // Refused needs a reason; the address is given back.
    await decide({ version: item.version, approve: false }).expect(400);
    const refused = (
      await decide({ version: item.version, approve: false, reason: 'Logo unclear' }).expect(200)
    ).body.data as AdminPlatform;
    expect(refused).toMatchObject({ state: 'REJECTED', request: { reason: 'Logo unclear' } });
    const free = await http.get(`${base}/address`).query({ address: 'hany-one' }).set(t.headers);
    expect(free.body.data.available).toBe(true);
    await decide({ version: refused.version, approve: true }).expect(409);

    let p = (
      await send(t, {
        version: (await mine(t)).version,
        name: 'Hany',
        address: 'hany-one',
        color: 'teal',
      }).expect(200)
    ).body.data as OwnPlatform;
    const live = (await decide({ version: p.version, approve: true }).expect(200)).body
      .data as AdminPlatform;
    expect(live).toMatchObject({
      state: 'LIVE',
      request: null,
      live: { name: 'Hany', address: 'hany-one', host: 'hany-one.localhost:4200' },
    });

    // The colour changes at once; a new address waits, the live one stays.
    p = (
      await send(t, {
        version: live.version,
        name: 'Hany',
        address: 'hany-one',
        color: 'green',
      }).expect(200)
    ).body.data as OwnPlatform;
    expect(p).toMatchObject({ state: 'LIVE', color: 'green', request: null });
    p = (
      await send(t, {
        version: p.version,
        name: 'Mr Hany',
        address: 'hany-two',
        color: 'green',
      }).expect(200)
    ).body.data as OwnPlatform;
    expect(p).toMatchObject({
      state: 'LIVE',
      live: { address: 'hany-one' },
      request: { address: 'hany-two', state: 'PENDING' },
    });
    const moved = (await decide({ version: p.version, approve: true }).expect(200)).body
      .data as AdminPlatform;
    expect(moved.live).toMatchObject({ name: 'Mr Hany', address: 'hany-two' });
    const forwarding = await appDb.pool.query(
      `select kind, until > now() + interval '89 days' as long from platform_addresses where address = 'hany-one'`,
    );
    expect(forwarding.rows[0]).toEqual({ kind: 'OLD', long: true });

    // Another teacher cannot take the old address while it forwards.
    const check = await http
      .get(`${base}/address`)
      .query({ address: 'hany-one' })
      .set(other.headers);
    expect(check.body.data.available).toBe(false);

    // Suspended: the owner can change nothing until it is resumed.
    const suspend = (body: object) =>
      http.post(`/api/v1/admin/platforms/${t.workspaceId}/suspend`).set(admin).send(body);
    await suspend({ version: moved.version, suspend: true }).expect(400);
    const stopped = (
      await suspend({ version: moved.version, suspend: true, reason: 'Copyright' }).expect(200)
    ).body.data as AdminPlatform;
    expect(stopped).toMatchObject({ state: 'SUSPENDED', suspendedReason: 'Copyright' });
    expect(
      (
        await send(t, {
          version: stopped.version,
          name: 'X y',
          address: 'hany-two',
          color: 'red',
        }).expect(409)
      ).body.code,
    ).toBe('PLATFORM_SUSPENDED');
    const resumed = (await suspend({ version: stopped.version, suspend: false }).expect(200)).body
      .data as AdminPlatform;
    expect(resumed.state).toBe('LIVE');

    const audit = await owner.pool.query(
      `select action from audit_logs where workspace_id = $1 and action like 'platform.%' order by occurred_at`,
      [t.workspaceId],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'platform.logo',
      'platform.request',
      'platform.reject',
      'platform.request',
      'platform.approve',
      'platform.color',
      'platform.request',
      'platform.approve',
      'platform.suspend',
      'platform.resume',
    ]);
  });

  /** A published course with one lesson, given to `email`. */
  async function givenCourse(t: { headers: Record<string, string> }, title: string, email: string) {
    const api = '/api/v1/workspace';
    const course = (
      await http
        .post(`${api}/courses`)
        .set(t.headers)
        .send({ title, gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    let detail = (
      await http
        .post(`${api}/courses/${course.id}/units`)
        .set(t.headers)
        .send({ title: 'Motion' })
        .expect(201)
    ).body.data as CourseDetail;
    detail = (
      await http
        .post(`${api}/courses/${course.id}/lessons`)
        .set(t.headers)
        .send({ unitId: detail.units[0].id, title: 'One' })
        .expect(201)
    ).body.data as CourseDetail;
    await http
      .post(`${api}/courses/${course.id}/publish`)
      .set(t.headers)
      .send({ version: detail.version })
      .expect(200);
    await http
      .post(`${api}/access`)
      .set(t.headers)
      .send({ identifier: email, target: { kind: 'COURSE', id: course.id }, endsOn: null })
      .expect(201);
    return course.id;
  }

  it('opens at its address for that teacher only, and forwards when it moves or stops', async () => {
    const t = await teacherWorkspace();
    const other = await teacherWorkspace();
    const student = await signUp('STUDENT');
    const own = await givenCourse(t, 'Nour physics', student.email);
    const theirs = await givenCourse(other, 'Other physics', student.email);
    const admin = await signedInAdmin();
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        t.workspaceId,
      ])
    ).rows[0].slug;
    const host = async (name: string) =>
      (await http.get('/api/v1/public/platform').query({ host: name }).expect(200)).body.data as {
        kind: string;
        platform: PlatformBrand;
      };

    expect(await host('localhost:4200')).toEqual({ kind: 'MAIN' });
    expect(await host('www.localhost:4200')).toEqual({ kind: 'MAIN' });
    expect(await host('example.com')).toEqual({ kind: 'MAIN' });
    expect(await host('nobody-here.localhost:4200')).toEqual({ kind: 'UNKNOWN' });
    expect(await host('a.b.localhost:4200')).toEqual({ kind: 'UNKNOWN' });

    await upload(t, await logo(512, 512)).expect(200);
    await send(t, {
      version: (await mine(t)).version,
      name: 'Nour',
      address: 'nour-one',
      color: 'green',
    }).expect(200);
    // Still waiting for the Super Admin.
    expect(await host('nour-one.localhost:4200')).toEqual({ kind: 'UNKNOWN' });
    const decide = async (body: object) =>
      http
        .post(`/api/v1/admin/platforms/${t.workspaceId}/decide`)
        .set(admin)
        .send({ version: (await mine(t)).version, ...body })
        .expect(200);
    await decide({ approve: true });
    const live = await host('NOUR-ONE.localhost:4200');
    expect(live).toMatchObject({
      kind: 'PLATFORM',
      platform: {
        workspaceId: t.workspaceId,
        slug,
        name: 'Nour',
        address: 'nour-one',
        host: 'nour-one.localhost:4200',
        origin: 'http://nour-one.localhost:4200',
        color: 'green',
        mainUrl: 'http://localhost:4200',
      },
    });
    expect(live.platform.logoUrl).toMatch(/\.png$/);

    // The colour shows at once, though answers are cached.
    await send(t, {
      version: (await mine(t)).version,
      name: 'Nour',
      address: 'nour-one',
      color: 'blue',
    }).expect(200);
    expect((await host('nour-one.localhost:4200')).platform.color).toBe('blue');

    // Through the platform the student sees that teacher's courses only; on Lernova, all of them.
    const library = async (headers: Record<string, string>) =>
      (
        (await http.get('/api/v1/learn/library').set(headers).expect(200)).body
          .data as LibraryItem[]
      ).map((i) => i.id);
    expect((await library(as(student.token))).sort()).toEqual([own, theirs].sort());
    expect(await library({ ...as(student.token), Host: 'nour-one.localhost:4200' })).toEqual([own]);

    // A code asked for on the platform names it.
    await http
      .post('/api/v1/auth/password/forgot')
      .set('Host', 'nour-one.localhost:4200')
      .send({ identifier: student.email })
      .expect(200);
    expect(otp.sent.at(-1)).toMatchObject({ destination: student.email, brand: 'Nour' });
    // The sign-up code, asked for on Lernova, did not.
    expect(otp.sent.find((m) => m.destination === student.email)?.brand).toBeUndefined();

    // A new address: the old one sends visitors on, with the same path.
    await send(t, {
      version: (await mine(t)).version,
      name: 'Nour',
      address: 'nour-two',
      color: 'blue',
    }).expect(200);
    await decide({ approve: true });
    expect(await host('nour-one.localhost:4200')).toEqual({
      kind: 'MOVED',
      to: 'http://nour-two.localhost:4200',
      keepPath: true,
    });
    expect((await host('nour-two.localhost:4200')).kind).toBe('PLATFORM');

    // Stopped: the address says it ended and points to Lernova.
    const page = { kind: 'ENDED', name: 'Nour', mainUrl: 'http://localhost:4200' };
    const suspend = async (body: object) =>
      http
        .post(`/api/v1/admin/platforms/${t.workspaceId}/suspend`)
        .set(admin)
        .send({ version: (await mine(t)).version, ...body })
        .expect(200);
    await suspend({ suspend: true, reason: 'Checking the name' });
    expect(await host('nour-two.localhost:4200')).toEqual(page);
    await suspend({ suspend: false });
    expect((await host('nour-two.localhost:4200')).kind).toBe('PLATFORM');

    // The subscription ran out long ago: the same, once the cached answer expires.
    await owner.pool.query(
      `update workspace_subscriptions set starts_at = now() - interval '2 years',
         ends_at = now() - interval '1 year' where workspace_id = $1`,
      [t.workspaceId],
    );
    await app.get(RedisService).client.del('plat:host:nour-two');
    expect(await host('nour-two.localhost:4200')).toEqual(page);
  });

  it('opens a center platform on the center page, with the center content only', async () => {
    const c = await teacherWorkspace();
    // The same plan and request flow; only the workspace type differs (M5.4b).
    await owner.pool.query(`update workspaces set type = 'CENTER' where id = $1`, [c.workspaceId]);
    await app.get(RedisService).client.flushall();
    const other = await teacherWorkspace();
    const student = await signUp('STUDENT');
    const own = await givenCourse(c, 'Center physics', student.email);
    const theirs = await givenCourse(other, 'Teacher physics', student.email);
    const admin = await signedInAdmin();

    await upload(c, await logo(512, 512)).expect(200);
    await send(c, {
      version: (await mine(c)).version,
      name: 'Nour Center',
      address: 'nour-center',
      color: 'green',
    }).expect(200);
    const listed = (await http.get('/api/v1/admin/platforms').set(admin).expect(200)).body
      .data as AdminPlatform[];
    expect(listed.find((p) => p.workspace.id === c.workspaceId)?.workspace.type).toBe('CENTER');
    expect(
      listed.find((p) => p.workspace.id === other.workspaceId)?.workspace.type,
    ).toBeUndefined();
    await http
      .post(`/api/v1/admin/platforms/${c.workspaceId}/decide`)
      .set(admin)
      .send({ version: (await mine(c)).version, approve: true })
      .expect(200);

    const live = (
      await http.get('/api/v1/public/platform').query({ host: 'nour-center.localhost:4200' })
    ).body.data as { kind: string; platform: PlatformBrand };
    expect(live).toMatchObject({
      kind: 'PLATFORM',
      platform: { workspaceId: c.workspaceId, workspaceType: 'CENTER', name: 'Nour Center' },
    });
    const library = async (headers: Record<string, string>) =>
      (
        (await http.get('/api/v1/learn/library').set(headers).expect(200)).body
          .data as LibraryItem[]
      ).map((i) => i.id);
    expect((await library(as(student.token))).sort()).toEqual([own, theirs].sort());
    expect(await library({ ...as(student.token), Host: 'nour-center.localhost:4200' })).toEqual([
      own,
    ]);
  });
});
