import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail } from '@edu/shared';
import { eq } from 'drizzle-orm';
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
import { runScoped } from '../../src/database/database.service.js';
import { courses } from '../../src/modules/content/infrastructure/content.schema.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Courses, units and lessons over HTTP (M1.1): outline edits, versions, permissions, isolation.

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
  id: `content-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('content: courses', () => {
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
    const identifier = `user${n}.content@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `content-teacher-${next()}` })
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

  async function createCourse(headers: Record<string, string>, title = 'Physics, term one') {
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(headers)
      .send({ title, gradeLevelId, subjectId })
      .expect(201);
    return res.body.data as CourseDetail;
  }

  it('builds an outline: units, lessons, a move between units, then deletes', async () => {
    const { headers } = await teacherWorkspace();
    const course = await createCourse(headers);
    expect(course).toMatchObject({ status: 'DRAFT', kind: 'REGULAR', version: 1, units: [] });

    const base = `/api/v1/workspace/courses/${course.id}`;
    await http.post(`${base}/units`).set(headers).send({ title: 'Motion' }).expect(201);
    const twoUnits = (
      await http.post(`${base}/units`).set(headers).send({ title: 'Forces' }).expect(201)
    ).body.data as CourseDetail;
    const [motion, forces] = twoUnits.units;

    for (const title of ['Speed', 'Acceleration']) {
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: motion.id, title })
        .expect(201);
    }
    const built = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: forces.id, title: 'Newton' })
        .expect(201)
    ).body.data as CourseDetail;
    expect(built.units.map((u) => [u.title, u.lessons.map((l) => l.title)])).toEqual([
      ['Motion', ['Speed', 'Acceleration']],
      ['Forces', ['Newton']],
    ]);

    // Forces first; Acceleration moves to it.
    const [speed, acceleration] = built.units[0].lessons;
    const newton = built.units[1].lessons[0];
    const reordered = (
      await http
        .put(`${base}/outline`)
        .set(headers)
        .send({
          units: [
            { id: forces.id, lessonIds: [acceleration.id, newton.id] },
            { id: motion.id, lessonIds: [speed.id] },
          ],
        })
        .expect(200)
    ).body.data as CourseDetail;
    expect(reordered.units.map((u) => [u.title, u.lessons.map((l) => l.title)])).toEqual([
      ['Forces', ['Acceleration', 'Newton']],
      ['Motion', ['Speed']],
    ]);

    // A stale order (missing a lesson) is refused.
    const stale = await http
      .put(`${base}/outline`)
      .set(headers)
      .send({
        units: [
          { id: forces.id, lessonIds: [newton.id] },
          { id: motion.id, lessonIds: [] },
        ],
      })
      .expect(409);
    expect(stale.body.code).toBe('OUTLINE_CHANGED');

    // Deleting a unit deletes its lessons.
    const afterDelete = (
      await http.delete(`/api/v1/workspace/units/${forces.id}`).set(headers).expect(200)
    ).body.data as CourseDetail;
    expect(afterDelete.units.map((u) => u.title)).toEqual(['Motion']);
    expect(afterDelete.lessonCount).toBe(1);

    const list = await http.get('/api/v1/workspace/courses').set(headers).expect(200);
    expect(list.body.data.items[0]).toMatchObject({ id: course.id, unitCount: 1, lessonCount: 1 });

    await http.delete(base).set(headers).expect(204);
    await http.get(base).set(headers).expect(404);
    const empty = await http.get('/api/v1/workspace/courses').set(headers).expect(200);
    expect(empty.body.data.items).toEqual([]);
  });

  it('refuses an edit made from an old version', async () => {
    const { headers } = await teacherWorkspace();
    const course = await createCourse(headers);
    const base = `/api/v1/workspace/courses/${course.id}`;

    const edited = await http
      .patch(base)
      .set(headers)
      .send({ version: 1, title: 'Physics, revision', kind: 'REVISION' })
      .expect(200);
    expect(edited.body.data).toMatchObject({ version: 2, kind: 'REVISION' });

    const late = await http.patch(base).set(headers).send({ version: 1, title: 'Old tab' });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    const unit = (await http.post(`${base}/units`).set(headers).send({ title: 'One' })).body as {
      data: CourseDetail;
    };
    const withLesson = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: unit.data.units[0].id, title: 'First' })
    ).body as { data: CourseDetail };
    const lesson = withLesson.data.units[0].lessons[0];
    await http
      .patch(`/api/v1/workspace/lessons/${lesson.id}`)
      .set(headers)
      .send({ version: 1, description: 'Speed and velocity' })
      .expect(200);
    const lateLesson = await http
      .patch(`/api/v1/workspace/lessons/${lesson.id}`)
      .set(headers)
      .send({ version: 1, title: 'Again' });
    expect(lateLesson.body.code).toBe('VERSION_CONFLICT');
  });

  it('checks the grade and subject against the taxonomy', async () => {
    const { headers } = await teacherWorkspace();
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(headers)
      .send({ title: 'Course', gradeLevelId: subjectId, subjectId: gradeLevelId })
      .expect(400);
    expect(res.body.errors).toEqual([
      { field: 'gradeLevelId', code: 'INVALID' },
      { field: 'subjectId', code: 'INVALID' },
    ]);
  });

  it('keeps each workspace to its own courses', async () => {
    const a = await teacherWorkspace();
    const b = await teacherWorkspace();
    const course = await createCourse(a.headers);

    await http.get(`/api/v1/workspace/courses/${course.id}`).set(b.headers).expect(404);
    await http
      .post(`/api/v1/workspace/courses/${course.id}/units`)
      .set(b.headers)
      .send({ title: 'Intruder' })
      .expect(404);
    const listB = await http.get('/api/v1/workspace/courses').set(b.headers).expect(200);
    expect(listB.body.data.items).toEqual([]);

    // The database refuses it too, whatever the application does (row-level security).
    const readAs = (workspaceId: string) =>
      runScoped(appDb.db, { workspaceId }, (tx) =>
        tx.select().from(courses).where(eq(courses.id, course.id)),
      );
    expect(await readAs(a.workspaceId)).toHaveLength(1);
    expect(await readAs(b.workspaceId)).toHaveLength(0);
  });

  it('needs content permissions', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const course = await createCourse(headers);

    // An assistant who may only view courses.
    const assistant = await signUp('STUDENT');
    await http
      .post('/api/v1/workspace/invitations')
      .set(headers)
      .send({ email: assistant.email, roleIds: [], extraPermissions: ['content.course.view'] })
      .expect(201);
    const invitations = await http.get('/api/v1/me/invitations').set(as(assistant.token));
    const invitation = (invitations.body.data as { id: string }[])[0];
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(as(assistant.token))
      .expect(200);

    const viewer = as(assistant.token, workspaceId);
    await http.get(`/api/v1/workspace/courses/${course.id}`).set(viewer).expect(200);
    const denied = await http
      .post(`/api/v1/workspace/courses/${course.id}/units`)
      .set(viewer)
      .send({ title: 'Not allowed' })
      .expect(403);
    expect(denied.body).toMatchObject({
      code: 'PERMISSION_DENIED',
      missing: ['content.course.edit'],
    });
    await http.delete(`/api/v1/workspace/courses/${course.id}`).set(viewer).expect(403);
  });

  // ---- Publishing (M1.3) ----

  it('publishes now or later, refuses an empty course, and moves between states', async () => {
    const { headers } = await teacherWorkspace();
    const empty = await createCourse(headers, 'Empty course');
    const refused = await http
      .post(`/api/v1/workspace/courses/${empty.id}/publish`)
      .set(headers)
      .send({ version: empty.version })
      .expect(409);
    expect(refused.body.code).toBe('COURSE_EMPTY');

    const { course, lessonId } = await lessonIn(headers);
    const base = `/api/v1/workspace/courses/${course.id}`;
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const scheduled = (
      await http
        .post(`${base}/publish`)
        .set(headers)
        .send({ version: 1, publishAt: later })
        .expect(200)
    ).body.data as CourseDetail;
    expect(scheduled).toMatchObject({ status: 'PUBLISHED', version: 2 });
    expect(Date.parse(scheduled.publishAt!)).toBe(Date.parse(later));

    // Not live yet: it can be moved to now; once live it cannot be "published" again.
    const live = (await http.post(`${base}/publish`).set(headers).send({ version: 2 }).expect(200))
      .body.data as CourseDetail;
    expect(Date.parse(live.publishAt!)).toBeLessThanOrEqual(Date.now());
    const again = await http.post(`${base}/publish`).set(headers).send({ version: 3 }).expect(409);
    expect(again.body).toMatchObject({ code: 'COURSE_STATUS_CONFLICT', currentState: 'PUBLISHED' });

    const tooFar = new Date(Date.now() + 400 * 86_400_000).toISOString();
    await http.post(`${base}/unpublish`).set(headers).send({ version: 3 }).expect(200);
    const far = await http
      .post(`${base}/publish`)
      .set(headers)
      .send({ version: 4, publishAt: tooFar })
      .expect(400);
    expect(far.body.errors).toContainEqual({ field: 'publishAt', code: 'TOO_LATE' });

    await http.post(`${base}/publish`).set(headers).send({ version: 4 }).expect(200);
    const archived = (
      await http.post(`${base}/archive`).set(headers).send({ version: 5 }).expect(200)
    ).body.data as CourseDetail;
    expect(archived.status).toBe('ARCHIVED');
    // An old version is refused like any other edit.
    await http.post(`${base}/unpublish`).set(headers).send({ version: 5 }).expect(409);

    // A lesson: scheduled, then hidden, and a free preview.
    const lessonUrl = `/api/v1/workspace/lessons/${lessonId}/release`;
    const missing = await http
      .put(lessonUrl)
      .set(headers)
      .send({ version: 1, visibility: 'SCHEDULED', isFreePreview: false })
      .expect(400);
    expect(missing.body.errors).toContainEqual({ field: 'releaseAt', code: 'REQUIRED' });
    const lesson = (
      await http
        .put(lessonUrl)
        .set(headers)
        .send({ version: 1, visibility: 'SCHEDULED', releaseAt: later, isFreePreview: true })
        .expect(200)
    ).body.data;
    expect(lesson).toMatchObject({ visibility: 'SCHEDULED', isFreePreview: true, version: 2 });
    const hidden = (
      await http
        .put(lessonUrl)
        .set(headers)
        .send({ version: 2, visibility: 'HIDDEN', isFreePreview: false })
        .expect(200)
    ).body.data;
    expect(hidden).toMatchObject({ visibility: 'HIDDEN', releaseAt: null });

    const audit = await owner.pool.query(
      `select action from audit_logs where entity_id = any($1) and action like 'content.%' order by occurred_at, id`,
      [[course.id, lessonId]],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'content.course.create',
      'content.course.publish',
      'content.course.publish',
      'content.course.unpublish',
      'content.course.publish',
      'content.course.archive',
      'content.lesson.release',
      'content.lesson.release',
    ]);
  });

  it('needs the publish permission to publish', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const { course } = await lessonIn(headers);
    const assistant = await signUp('STUDENT');
    await http
      .post('/api/v1/workspace/invitations')
      .set(headers)
      .send({
        email: assistant.email,
        roleIds: [],
        extraPermissions: ['content.course.view', 'content.course.edit'],
      })
      .expect(201);
    const invitations = await http.get('/api/v1/me/invitations').set(as(assistant.token));
    await http
      .post(`/api/v1/me/invitations/${(invitations.body.data as { id: string }[])[0].id}/accept`)
      .set(as(assistant.token))
      .expect(200);
    const denied = await http
      .post(`/api/v1/workspace/courses/${course.id}/publish`)
      .set(as(assistant.token, workspaceId))
      .send({ version: 1 })
      .expect(403);
    expect(denied.body).toMatchObject({ missing: ['content.lesson.publish'] });
  });

  // ---- Lesson media (M1.2) ----

  const pdf = (size: number) => {
    const bytes = Buffer.alloc(size, 0x20);
    bytes.write('%PDF-1.7\n', 0);
    return bytes;
  };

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

  async function lessonIn(headers: Record<string, string>) {
    const course = await createCourse(headers);
    const base = `/api/v1/workspace/courses/${course.id}`;
    const unit = (await http.post(`${base}/units`).set(headers).send({ title: 'Unit' })).body
      .data as CourseDetail;
    const withLesson = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: unit.units[0].id, title: 'Lesson' })
    ).body.data as CourseDetail;
    return { course, lessonId: withLesson.units[0].lessons[0].id };
  }

  async function upload(
    headers: Record<string, string>,
    lessonId: string,
    fileName: string,
    bytes: Buffer,
    kind: 'VIDEO' | 'DOCUMENT',
  ) {
    const ticket = await http
      .post(`/api/v1/workspace/lessons/${lessonId}/media`)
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
    return { mediaId: media.id, uploadUrl };
  }

  it('uploads a PDF in chunks, resumes after a wrong offset, and serves it', async () => {
    const { headers } = await teacherWorkspace();
    const { course, lessonId } = await lessonIn(headers);
    const file = pdf(3000);

    const ticket = await http
      .post(`/api/v1/workspace/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind: 'DOCUMENT', fileName: 'Chapter 1.pdf', sizeBytes: file.length })
      .expect(201);
    const { uploadUrl, media } = ticket.body.data as { uploadUrl: string; media: { id: string } };
    const put = (offset: number, part: Buffer) =>
      http
        .put(uploadUrl)
        .set('Upload-Offset', String(offset))
        .set('Content-Type', 'application/octet-stream')
        .send(part);

    expect((await put(0, file.subarray(0, 1000))).body.data.receivedBytes).toBe(1000);
    // A repeated chunk is refused with the real position, so the client can go on from there.
    const stale = await put(0, file.subarray(0, 1000)).expect(409);
    expect(stale.body).toMatchObject({ code: 'UPLOAD_OFFSET_MISMATCH', receivedBytes: 1000 });
    const early = await http.post(`/api/v1/workspace/media/${media.id}/complete`).set(headers);
    expect(early.body).toMatchObject({ code: 'UPLOAD_INCOMPLETE', receivedBytes: 1000 });
    await put(1000, file.subarray(1000)).expect(200);

    const done = await http
      .post(`/api/v1/workspace/media/${media.id}/complete`)
      .set(headers)
      .expect(200);
    expect(done.body.data).toMatchObject({ status: 'READY', kind: 'DOCUMENT', sizeBytes: 3000 });

    const detail = await http.get(`/api/v1/workspace/courses/${course.id}`).set(headers);
    expect(detail.body.data.units[0].lessons[0].media).toHaveLength(1);

    const link = await http.get(`/api/v1/workspace/media/${media.id}/url`).set(headers).expect(200);
    const served = await http.get(link.body.data.url as string).expect(200);
    expect(served.headers['content-type']).toBe('application/pdf');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(
      Buffer.from(served.body as Buffer)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    const usage = await http.get('/api/v1/workspace/media/usage').set(headers).expect(200);
    expect(usage.body.data.usedBytes).toBe(3000);
  });

  it('reads a video length and refuses a file that is not what its name says', async () => {
    const { headers } = await teacherWorkspace();
    const { lessonId } = await lessonIn(headers);

    const video = await upload(headers, lessonId, 'Lesson 1.mp4', mp4(754), 'VIDEO');
    const ready = await http
      .post(`/api/v1/workspace/media/${video.mediaId}/complete`)
      .set(headers)
      .expect(200);
    expect(ready.body.data).toMatchObject({ status: 'READY', durationSeconds: 754 });

    const fake = await upload(
      headers,
      lessonId,
      'notes.pdf',
      Buffer.from('<html><script>alert(1)</script></html>'),
      'DOCUMENT',
    );
    const refused = await http
      .post(`/api/v1/workspace/media/${fake.mediaId}/complete`)
      .set(headers)
      .expect(422);
    expect(refused.body.code).toBe('MEDIA_INVALID_FILE');
    const row = await owner.pool.query(
      `select status, provider_ref from media_assets where id = $1`,
      [fake.mediaId],
    );
    expect(row.rows[0].status).toBe('FAILED');
    expect(existsSync(join(mediaDir, ...(row.rows[0].provider_ref as string).split('/')))).toBe(
      false,
    );
    await http.get(`/api/v1/workspace/media/${fake.mediaId}/url`).set(headers).expect(409);

    // The name decides the kind too.
    const wrongType = await http
      .post(`/api/v1/workspace/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind: 'VIDEO', fileName: 'virus.exe', sizeBytes: 10 })
      .expect(400);
    expect(wrongType.body.errors).toContainEqual({
      field: 'fileName',
      code: 'FILE_TYPE_NOT_ALLOWED',
    });
  });

  it('keeps uploads within the plan storage', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const { lessonId } = await lessonIn(headers);
    // Fill the 100 GB plan.
    await owner.pool.query(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
       select $1, 'VIDEO', 'READY', 'LOCAL', 'x', 'big.mp4', 'video/mp4', 100 * 1024::bigint ^ 3, owner_user_id
       from workspaces where id = $1`,
      [workspaceId],
    );
    const res = await http
      .post(`/api/v1/workspace/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind: 'DOCUMENT', fileName: 'one-more.pdf', sizeBytes: 10 })
      .expect(409);
    expect(res.body).toMatchObject({ code: 'STORAGE_LIMIT_REACHED', limitBytes: 100 * 1024 ** 3 });
  });

  it('deletes the files of a deleted lesson, and keeps them to their workspace', async () => {
    const a = await teacherWorkspace();
    const b = await teacherWorkspace();
    const { lessonId } = await lessonIn(a.headers);
    const doc = await upload(a.headers, lessonId, 'sheet.pdf', pdf(500), 'DOCUMENT');
    await http.post(`/api/v1/workspace/media/${doc.mediaId}/complete`).set(a.headers).expect(200);

    // Another workspace cannot see, open or delete it.
    await http.get(`/api/v1/workspace/media/${doc.mediaId}/url`).set(b.headers).expect(404);
    await http.delete(`/api/v1/workspace/media/${doc.mediaId}`).set(b.headers).expect(404);

    const filesBefore = readdirSync(join(mediaDir, a.workspaceId));
    expect(filesBefore).toHaveLength(1);
    await http.delete(`/api/v1/workspace/lessons/${lessonId}`).set(a.headers).expect(200);
    expect(readdirSync(join(mediaDir, a.workspaceId))).toHaveLength(0);
    const usage = await http.get('/api/v1/workspace/media/usage').set(a.headers);
    expect(usage.body.data.usedBytes).toBe(0);
  });
});
