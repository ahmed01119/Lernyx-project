import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PublicPageSettings } from '@edu/shared';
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
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-page-'));

// The teacher's public page settings over HTTP (M1.4a): text, contacts, photo, versions, audit.

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(200, 7),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]);
const emptyLinks = { facebook: '', youtube: '', tiktok: '', telegram: '' };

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
  id: `page-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('public page settings', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
  let appDb: TestDatabase;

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
    const identifier = `user${n}.page@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `page-teacher-${next()}` })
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
    return { headers: as(teacher.token, workspaceId), workspaceId, token: teacher.token };
  }

  const page = '/api/v1/workspace/public-page';
  const photosOf = (workspaceId: string) => {
    const dir = join(mediaDir, 'public', workspaceId);
    return existsSync(dir) ? readdirSync(dir) : [];
  };

  it('starts empty, saves cleaned text and contacts, and audits the change', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const empty = (await http.get(page).set(headers).expect(200)).body.data as PublicPageSettings;
    expect(empty).toMatchObject({
      name: 'Physics with Mr. Hany',
      headline: null,
      bio: null,
      whatsapp: null,
      photoUrl: null,
      version: 1,
      updatedAt: null,
      links: { facebook: null, youtube: null, tiktok: null, telegram: null },
    });
    expect(empty.slug).toMatch(/^page-teacher-/);

    const saved = (
      await http
        .put(page)
        .set(headers)
        .send({
          version: 1,
          headline: '  مدرس فيزياء للثانوية العامة ',
          bio: 'عشر سنين في تدريس الفيزياء.',
          whatsapp: '٠١٠١٢٣٤٥٦٧٨',
          links: { ...emptyLinks, facebook: 'www.facebook.com/mr.hany', telegram: 't.me/mrhany' },
        })
        .expect(200)
    ).body.data as PublicPageSettings;
    expect(saved).toMatchObject({
      headline: 'مدرس فيزياء للثانوية العامة',
      whatsapp: '+201012345678',
      version: 2,
      links: {
        facebook: 'https://facebook.com/mr.hany',
        youtube: null,
        tiktok: null,
        telegram: 'https://t.me/mrhany',
      },
    });
    expect(saved.updatedAt).not.toBeNull();

    // The same version again: someone else saved meanwhile.
    const stale = await http
      .put(page)
      .set(headers)
      .send({ version: 1, headline: '', bio: '', whatsapp: '', links: emptyLinks })
      .expect(409);
    expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    const audit = await owner.pool.query(
      `select action, after from audit_logs where entity_id = $1 and action like 'workspace.public_page.%'`,
      [workspaceId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].after).toMatchObject({ whatsapp: '+201012345678' });
  });

  it('names each wrong field', async () => {
    const { headers } = await teacherWorkspace();
    const res = await http
      .put(page)
      .set(headers)
      .send({
        version: 1,
        headline: 'x'.repeat(81),
        bio: '',
        whatsapp: '0123',
        links: { ...emptyLinks, youtube: 'facebook.com/x', tiktok: 'javascript:alert(1)' },
      })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual(
      expect.arrayContaining([
        { field: 'headline', code: 'TOO_LONG' },
        { field: 'whatsapp', code: 'INVALID_PHONE' },
        { field: 'links.youtube', code: 'INVALID_LINK' },
        { field: 'links.tiktok', code: 'INVALID_LINK' },
      ]),
    );
  });

  it('sets, serves, replaces and removes the photo', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const first = (
      await http
        .put(`${page}/photo`)
        .set(headers)
        .set('Content-Type', 'image/png')
        .send(PNG)
        .expect(200)
    ).body.data as PublicPageSettings;
    expect(first.photoUrl).toMatch(
      new RegExp(`^/api/v1/public/photos/${workspaceId}/[0-9a-f-]{36}\\.png$`),
    );
    expect(first.version).toBe(2);

    // Public: no session needed, cached for good, never run as a page.
    const served = await http.get(first.photoUrl!).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0);

    // The declared type does not matter: the bytes say JPEG.
    const second = (
      await http
        .put(`${page}/photo`)
        .set(headers)
        .set('Content-Type', 'image/png')
        .send(JPEG)
        .expect(200)
    ).body.data as PublicPageSettings;
    expect(second.photoUrl).toMatch(/\.jpg$/);
    expect(photosOf(workspaceId)).toHaveLength(1);
    await http.get(first.photoUrl!).expect(404);

    // Text saved after a photo change uses the new version, and keeps the photo.
    const text = (
      await http
        .put(page)
        .set(headers)
        .send({
          version: second.version,
          headline: 'Physics',
          bio: '',
          whatsapp: '',
          links: emptyLinks,
        })
        .expect(200)
    ).body.data as PublicPageSettings;
    expect(text.photoUrl).toBe(second.photoUrl);

    const removed = (await http.delete(`${page}/photo`).set(headers).expect(200)).body
      .data as PublicPageSettings;
    expect(removed).toMatchObject({ photoUrl: null, headline: 'Physics' });
    expect(photosOf(workspaceId)).toHaveLength(0);

    const audit = await owner.pool.query(
      `select count(*)::int as n from audit_logs where entity_id = $1 and action = 'workspace.public_page.photo'`,
      [workspaceId],
    );
    expect(audit.rows[0].n).toBe(3);
  });

  it('refuses files that are not pictures, and pictures over 1 MB', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const svg = await http
      .put(`${page}/photo`)
      .set(headers)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))
      .expect(422);
    expect(svg.body.code).toBe('PHOTO_INVALID');
    const big = await http
      .put(`${page}/photo`)
      .set(headers)
      .set('Content-Type', 'image/png')
      .send(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))
      .expect(413);
    expect(big.body.code).toBe('PHOTO_TOO_LARGE');
    expect(photosOf(workspaceId)).toHaveLength(0);
    await http.get('/api/v1/public/photos/../../etc/passwd').expect(404);
  });

  it('is only for the workspace team: a student or another teacher cannot read it', async () => {
    const { workspaceId } = await teacherWorkspace();
    const student = await signUp('STUDENT');
    const asStudent = await http.get(page).set(as(student.token, workspaceId));
    expect([403, 404]).toContain(asStudent.status);
    const other = await teacherWorkspace();
    const crossed = await http.get(page).set(as(other.token, workspaceId));
    expect([403, 404]).toContain(crossed.status);
    // Row-level security: the app's role sees no profile rows without a workspace.
    const rows = await appDb.pool.query(`select count(*)::int as n from workspace_profiles`);
    expect(rows.rows[0].n).toBe(0);
  });
});
