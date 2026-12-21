import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type AccessGrant,
  type BookDetail,
  cairoToday,
  type CourseAccess,
  type CourseDetail,
  type LearnLesson,
  type LibraryItem,
  type StudentAccess,
  type WorkspaceBilling,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-access-'));

// Access given by hand over HTTP (M2.1b): giving, changing and revoking it, lessons opening for
// holders, the plan's student limit, and courses or books whose buyers keep them.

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
  id: `access-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('access grants', () => {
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
    const identifier = `user${n}.access@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `access-teacher-${next()}` })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('ACCESS_TEAM', 'فريق', 'Team')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, 1000, 100, 50 from platform_plans where code = 'ACCESS_TEAM'
      on conflict do nothing`);
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'ACCESS_TEAM'`,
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

  /** A minimal MP4: `ftyp`, media data, then `moov` with a movie header of `seconds`. */
  const mp4 = (seconds: number) => {
    const box = (type: string, body: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(8 + body.length, 0);
      head.write(type, 4, 'latin1');
      return Buffer.concat([head, body]);
    };
    const mvhd = Buffer.alloc(20);
    mvhd.writeUInt32BE(600, 12);
    mvhd.writeUInt32BE(600 * seconds, 16);
    return Buffer.concat([
      box('ftyp', Buffer.from('isom0000')),
      box('mdat', Buffer.alloc(4096)),
      box('moov', box('mvhd', mvhd)),
    ]);
  };
  const pdf = () => {
    const bytes = Buffer.alloc(2000, 0x20);
    bytes.write('%PDF-1.7\n', 0);
    return bytes;
  };

  async function upload(
    headers: Record<string, string>,
    lessonId: string,
    fileName: string,
    bytes: Buffer,
    kind: 'VIDEO' | 'DOCUMENT',
  ) {
    const ticket = await http
      .post(`${api}/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind, fileName, sizeBytes: bytes.length })
      .expect(201);
    const { uploadUrl, media } = ticket.body.data as { uploadUrl: string; media: { id: string } };
    await http
      .put(uploadUrl)
      .set('Upload-Offset', '0')
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
    await http.post(`${api}/media/${media.id}/complete`).set(headers).expect(200);
    return media.id;
  }

  /** A live course: free video lesson, paid video lesson, free PDF lesson, hidden lesson. */
  async function liveCourse() {
    const teacher = await teacherWorkspace();
    const { headers, workspaceId } = teacher;
    const slug = (
      await owner.pool.query(`select slug from workspaces where id = $1`, [workspaceId])
    ).rows[0].slug as string;
    const course = await createCourse(headers, 'Physics');
    let detail = (
      await http
        .post(`${api}/courses/${course.id}/units`)
        .set(headers)
        .send({ title: 'Motion' })
        .expect(201)
    ).body.data as CourseDetail;
    const unitId = detail.units[0].id;
    for (const title of ['Speed', 'Force', 'Notes', 'Secret']) {
      detail = (
        await http
          .post(`${api}/courses/${course.id}/lessons`)
          .set(headers)
          .send({ unitId, title })
          .expect(201)
      ).body.data as CourseDetail;
    }
    const byTitle = (t: string) => detail.units[0].lessons.find((l) => l.title === t)!;
    const [speed, force, notes, secret] = ['Speed', 'Force', 'Notes', 'Secret'].map(byTitle);
    const speedVideo = await upload(headers, speed.id, 'speed.mp4', mp4(100), 'VIDEO');
    const forceVideo = await upload(headers, force.id, 'force.mp4', mp4(60), 'VIDEO');
    const notesPdf = await upload(headers, notes.id, 'notes.pdf', pdf(), 'DOCUMENT');
    const release = (id: string, version: number, body: object) =>
      http
        .put(`${api}/lessons/${id}/release`)
        .set(headers)
        .send({ version, ...body })
        .expect(200);
    await release(speed.id, speed.version, { visibility: 'WITH_COURSE', isFreePreview: true });
    await release(notes.id, notes.version, { visibility: 'WITH_COURSE', isFreePreview: true });
    await release(secret.id, secret.version, { visibility: 'HIDDEN', isFreePreview: true });
    const version = (await http.get(`${api}/courses/${course.id}`).set(headers)).body.data
      .version as number;
    await http
      .post(`${api}/courses/${course.id}/publish`)
      .set(headers)
      .send({ version })
      .expect(200);
    return { teacher, slug, course, speed, force, notes, secret, speedVideo, forceVideo, notesPdf };
  }

  const learn = (slug: string) => `/api/v1/learn/t/${slug}`;
  const inDays = (days: number) => cairoToday(new Date(Date.now() + days * 86_400_000));

  it('gives a student a course by hand, opens its lessons, and takes it back', async () => {
    const c = await liveCourse();
    const { headers } = c.teacher;
    const student = await signUp('STUDENT');
    const viewer = as(student.token);
    await http
      .get(`${learn(c.slug)}/lessons/${c.force.id}`)
      .set(viewer)
      .expect(403);
    expect(
      (
        await http
          .get(`${learn(c.slug)}/courses/${c.course.id}/access`)
          .set(viewer)
          .expect(200)
      ).body.data,
    ).toBeNull();

    // Only student accounts, found by phone or email.
    const teacherAccount = await signUp('TEACHER');
    for (const identifier of ['nobody.access@example.com', teacherAccount.email]) {
      const missing = await http
        .post(`${api}/access`)
        .set(headers)
        .send({ identifier, target: { kind: 'COURSE', id: c.course.id }, endsOn: null })
        .expect(400);
      expect(missing.body.errors).toEqual([{ field: 'identifier', code: 'STUDENT_NOT_FOUND' }]);
    }
    const past = await http
      .post(`${api}/access`)
      .set(headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: inDays(-1),
      })
      .expect(400);
    expect(past.body.errors).toEqual([{ field: 'endsOn', code: 'PAST' }]);

    const until = inDays(30);
    const grant = (
      await http
        .post(`${api}/access`)
        .set(headers)
        .send({
          identifier: student.email.toUpperCase(),
          target: { kind: 'COURSE', id: c.course.id },
          endsOn: until,
          note: 'Paid cash',
        })
        .expect(201)
    ).body.data as AccessGrant;
    expect(grant).toMatchObject({
      target: { kind: 'COURSE', id: c.course.id, title: 'Physics' },
      endsOn: until,
      current: true,
      source: 'MANUAL',
      note: 'Paid cash',
      version: 1,
    });
    await http
      .post(`${api}/access`)
      .set(headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: null,
      })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('ACCESS_EXISTS'));

    // The paid lesson opens; the outline lets them move through every lesson.
    const lesson = (
      await http
        .get(`${learn(c.slug)}/lessons/${c.force.id}`)
        .set(viewer)
        .expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons.every((l) => l.canWatch)).toBe(true);
    await http
      .post(`${learn(c.slug)}/media/${c.forceVideo}/play`)
      .set(viewer)
      .expect(200);
    expect(
      (
        await http
          .get(`${learn(c.slug)}/courses/${c.course.id}/access`)
          .set(viewer)
          .expect(200)
      ).body.data as CourseAccess,
    ).toEqual({ endsOn: until });

    // The students page; the plan counts one student.
    const list = (await http.get(`${api}/access`).set(headers).expect(200)).body
      .data as StudentAccess[];
    expect(list).toHaveLength(1);
    expect(list[0].student).toMatchObject({ id: student.userId, email: student.email });
    expect(list[0].grants.map((g) => g.id)).toEqual([grant.id]);
    const billing = (await http.get(`${api}/billing`).set(headers).expect(200)).body
      .data as WorkspaceBilling;
    expect(billing.usage.students.used).toBe(1);

    // A held course keeps its buyers: no draft, no delete.
    const version = (await http.get(`${api}/courses/${c.course.id}`).set(headers)).body.data
      .version as number;
    await http
      .post(`${api}/courses/${c.course.id}/unpublish`)
      .set(headers)
      .send({ version })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('COURSE_HAS_BUYERS'));
    await http.delete(`${api}/courses/${c.course.id}`).set(headers).expect(409);

    // Forever, then revoked: locked again, and the student no longer counts.
    const changed = (
      await http
        .put(`${api}/access/${grant.id}`)
        .set(headers)
        .send({ version: 1, endsOn: null })
        .expect(200)
    ).body.data as AccessGrant;
    expect(changed).toMatchObject({ endsOn: null, version: 2 });
    await http
      .post(`${api}/access/${grant.id}/revoke`)
      .set(headers)
      .send({ version: 1 })
      .expect(409);
    await http
      .post(`${api}/access/${grant.id}/revoke`)
      .set(headers)
      .send({ version: 2 })
      .expect(204);
    await http
      .post(`${api}/access/${grant.id}/revoke`)
      .set(headers)
      .send({ version: 3 })
      .expect(404);
    await http
      .get(`${learn(c.slug)}/lessons/${c.force.id}`)
      .set(viewer)
      .expect(403);
    expect(
      (await http.get(`${api}/access`).set(headers).expect(200)).body.data as StudentAccess[],
    ).toEqual([]);
    expect(
      ((await http.get(`${api}/billing`).set(headers).expect(200)).body.data as WorkspaceBilling)
        .usage.students.used,
    ).toBe(0);

    const audit = await owner.pool.query(
      `select action from audit_logs where entity_id = $1 order by occurred_at, id`,
      [grant.id],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'commerce.access.grant',
      'commerce.access.update',
      'commerce.access.revoke',
    ]);
  });

  it('lists what a student holds with every teacher, and what ended', async () => {
    const [a, b] = [await liveCourse(), await liveCourse()];
    const student = await signUp('STUDENT');
    const library = async (token = student.token) =>
      (await http.get('/api/v1/learn/library').set(as(token)).expect(200)).body
        .data as LibraryItem[];
    const give = async (
      headers: Record<string, string>,
      target: { kind: 'COURSE' | 'BOOK'; id: string },
      endsOn: string | null,
    ) =>
      (
        await http
          .post(`${api}/access`)
          .set(headers)
          .send({ identifier: student.email, target, endsOn })
          .expect(201)
      ).body.data as AccessGrant;
    expect(await library()).toEqual([]);

    const until = inDays(30);
    const grantA = await give(a.teacher.headers, { kind: 'COURSE', id: a.course.id }, until);
    await give(b.teacher.headers, { kind: 'COURSE', id: b.course.id }, null);
    const book = (
      await http
        .post(`${api}/books`)
        .set(b.teacher.headers)
        .send({ title: 'Physics notes', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as BookDetail;
    await give(b.teacher.headers, { kind: 'BOOK', id: book.id }, null);

    // Newest first; the hidden lesson is not counted; a draft book is held but not shown yet.
    let mine = await library();
    expect(mine.map((i) => [i.id, i.state, i.endsOn])).toEqual([
      [book.id, 'UNAVAILABLE', null],
      [b.course.id, 'OPEN', null],
      [a.course.id, 'OPEN', until],
    ]);
    expect(mine[2]).toMatchObject({
      kind: 'COURSE',
      teacher: { slug: a.slug },
      onPage: true,
      progress: { done: 0, total: 3 },
      next: { id: a.speed.id, title: 'Speed', percent: 0 },
    });

    // The one opened last comes first and continues from there.
    await http
      .post(`${learn(a.slug)}/lessons/${a.notes.id}/complete`)
      .set(as(student.token))
      .expect(200);
    mine = await library();
    expect(mine[0]).toMatchObject({
      id: a.course.id,
      progress: { done: 1, total: 3 },
      next: { id: a.speed.id },
    });

    // Someone else sees none of it, and inside a workspace only its own grants show.
    expect(await library((await signUp('STUDENT')).token)).toEqual([]);
    const seen = async (workspaceId: string) => {
      const client = await appDb.pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `select set_config('app.user_id', $1, true), set_config('app.workspace_id', $2, true)`,
          [student.userId, workspaceId],
        );
        return (await client.query(`select id from access_grants`)).rowCount;
      } finally {
        await client.query('rollback');
        client.release();
      }
    };
    expect(await seen('')).toBe(3);
    expect(await seen(a.teacher.workspaceId)).toBe(1);
    expect(await seen(b.teacher.workspaceId)).toBe(2);

    // Not open yet, archived, ended, taken back.
    const course = (sql: string, id: string) =>
      owner.pool.query(`update courses set ${sql} where id = $1`, [id]);
    await course(`publish_at = now() + interval '2 days'`, b.course.id);
    const waiting = (await library()).find((i) => i.id === b.course.id)!;
    expect(waiting).toMatchObject({ state: 'SOON', next: null, onPage: false });
    expect(waiting.opensAt).toBeTruthy();
    await course(`status = 'ARCHIVED', publish_at = now()`, b.course.id);
    expect((await library()).find((i) => i.id === b.course.id)).toMatchObject({
      state: 'OPEN',
      onPage: false,
      next: { id: b.speed.id },
    });
    await owner.pool.query(`update access_grants set ends_on = $2 where id = $1`, [
      grantA.id,
      inDays(-1),
    ]);
    mine = await library();
    expect(mine.at(-1)).toMatchObject({
      id: a.course.id,
      state: 'ENDED',
      next: null,
      onPage: true,
    });
    // Given again: once, and open.
    await give(a.teacher.headers, { kind: 'COURSE', id: a.course.id }, null);
    mine = await library();
    expect(mine.filter((i) => i.id === a.course.id)).toEqual([
      expect.objectContaining({ state: 'OPEN', endsOn: null }),
    ]);
    await owner.pool.query(
      `update access_grants set revoked_at = now() where student_user_id = $1 and course_id = $2`,
      [student.userId, a.course.id],
    );
    expect((await library()).map((i) => i.id)).toEqual([book.id, b.course.id]);
  });

  it('ends access after its last day, holds to the plan limit, and keeps held books', async () => {
    const c = await liveCourse();
    const { headers, workspaceId } = c.teacher;
    const [first, second] = [await signUp('STUDENT'), await signUp('STUDENT')];
    const grant = (
      await http
        .post(`${api}/access`)
        .set(headers)
        .send({
          identifier: first.email,
          target: { kind: 'COURSE', id: c.course.id },
          endsOn: cairoToday(),
        })
        .expect(201)
    ).body.data as AccessGrant;
    // Today is the last day: still open.
    await http
      .get(`${learn(c.slug)}/lessons/${c.force.id}`)
      .set(as(first.token))
      .expect(200);

    // One student allowed: a second student is refused, more for the first is not.
    await owner.pool.query(
      `update platform_plan_versions set max_students = 1
       where id = (select plan_version_id from workspace_subscriptions where workspace_id = $1 order by starts_at desc limit 1)`,
      [workspaceId],
    );
    const book = (
      await http
        .post(`${api}/books`)
        .set(headers)
        .send({ title: 'Physics notes', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as BookDetail;
    const full = await http
      .post(`${api}/access`)
      .set(headers)
      .send({ identifier: second.email, target: { kind: 'COURSE', id: c.course.id }, endsOn: null })
      .expect(403);
    expect(full.body).toMatchObject({ code: 'PLAN_LIMIT_REACHED' });
    await http
      .post(`${api}/access`)
      .set(headers)
      .send({ identifier: first.email, target: { kind: 'BOOK', id: book.id }, endsOn: null })
      .expect(201);
    // A held book cannot be removed.
    await http
      .delete(`${api}/books/${book.id}`)
      .set(headers)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('BOOK_HAS_BUYERS'));

    // Its last day passed: the course locks again and the grant shows as ended.
    await owner.pool.query(`update access_grants set ends_on = $2 where id = $1`, [
      grant.id,
      inDays(-1),
    ]);
    await http
      .get(`${learn(c.slug)}/lessons/${c.force.id}`)
      .set(as(first.token))
      .expect(403);
    const listed = (await http.get(`${api}/access`).set(headers).expect(200)).body
      .data as StudentAccess[];
    expect(listed[0].grants.find((g) => g.id === grant.id)!.current).toBe(false);

    // Another workspace sees none of it.
    const other = await teacherWorkspace();
    expect((await http.get(`${api}/access`).set(other.headers).expect(200)).body.data).toEqual([]);
    await http
      .put(`${api}/access/${grant.id}`)
      .set(other.headers)
      .send({ version: 1, endsOn: null })
      .expect(404);
  });
});
