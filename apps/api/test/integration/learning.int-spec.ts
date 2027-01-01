import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ContinueItem,
  CourseDetail,
  HeartbeatResult,
  LearnLesson,
  LessonWatchStats,
  PlayTicket,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-learn-'));

// Watching over HTTP (M1.5a): who may open which lesson, play tickets, honest progress, previews.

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
  id: `learn-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('watching', () => {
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
    const identifier = `user${n}.learn@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `learn-teacher-${next()}` })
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
  /** Pretends the session's last report was `seconds` ago. */
  const age = (sessionId: string, seconds: number) =>
    owner.pool.query(
      `update watch_sessions set last_seen_at = now() - make_interval(secs => $2) where id = $1`,
      [sessionId, seconds],
    );

  it('opens free lessons only, counts what was really watched, and resumes', async () => {
    const c = await liveCourse();
    const student = await signUp('STUDENT');
    const me = as(student.token);

    const page = (
      await http
        .get(`${learn(c.slug)}/lessons/${c.speed.id}`)
        .set(me)
        .expect(200)
    ).body.data as LearnLesson;
    expect(page.preview).toBe(false);
    expect(page.outline[0].lessons.map((l) => [l.title, l.canWatch])).toEqual([
      ['Speed', true],
      ['Force', false],
      ['Notes', true],
    ]);
    expect(page.videos).toEqual([
      expect.objectContaining({ id: c.speedVideo, durationSeconds: 100, percent: 0 }),
    ]);
    expect(page).toMatchObject({ previousId: null, nextId: c.notes.id });

    const locked = await http
      .get(`${learn(c.slug)}/lessons/${c.force.id}`)
      .set(me)
      .expect(403);
    expect(locked.body.code).toBe('LESSON_LOCKED');
    await http
      .get(`${learn(c.slug)}/lessons/${c.secret.id}`)
      .set(me)
      .expect(404);
    await http
      .post(`${learn(c.slug)}/media/${c.forceVideo}/play`)
      .set(me)
      .expect(403);
    await http.get(`${learn(c.slug)}/lessons/${c.speed.id}`).expect(401);

    const ticket = (
      await http
        .post(`${learn(c.slug)}/media/${c.speedVideo}/play`)
        .set(me)
        .expect(200)
    ).body.data as PlayTicket;
    expect(ticket).toMatchObject({ durationSeconds: 100, resumeAt: 0 });
    expect(ticket.url).toMatch(/^\/api\/v1\/media\/local\/file\//);
    const beat = async (positionSeconds: number, ranges: [number, number][]) =>
      (
        await http
          .post(`${learn(c.slug)}/sessions/${ticket.sessionId}/heartbeat`)
          .set(me)
          .send({ positionSeconds, ranges })
          .expect(200)
      ).body.data as HeartbeatResult;

    // A minute of watching claimed at once is not believed.
    expect(await beat(60, [[0, 60]])).toMatchObject({ videoPercent: 0 });
    await age(ticket.sessionId, 40);
    expect(await beat(60, [[0, 60]])).toMatchObject({
      videoPercent: 60,
      lessonPercent: 60,
      lessonCompleted: false,
    });
    // Watching the same part again adds nothing; a jump to the end adds nothing either.
    await age(ticket.sessionId, 40);
    expect(
      await beat(100, [
        [0, 60],
        [99, 100],
      ]),
    ).toMatchObject({ videoPercent: 60 });
    await age(ticket.sessionId, 40);
    expect(await beat(50, [[60, 90]])).toMatchObject({ videoPercent: 90, lessonCompleted: true });

    const again = (
      await http
        .post(`${learn(c.slug)}/media/${c.speedVideo}/play`)
        .set(me)
        .expect(200)
    ).body.data as PlayTicket;
    expect(again.resumeAt).toBe(50);
    const after = (
      await http
        .get(`${learn(c.slug)}/lessons/${c.notes.id}`)
        .set(me)
        .expect(200)
    ).body.data as LearnLesson;
    expect(after.outline[0].lessons[0]).toMatchObject({
      title: 'Speed',
      completed: true,
      percent: 90,
    });
    expect(after.documents).toEqual([
      expect.objectContaining({ id: c.notesPdf, fileName: 'notes.pdf' }),
    ]);

    // A lesson of files only is finished by hand; one with a video is not.
    expect(
      (
        await http
          .post(`${learn(c.slug)}/lessons/${c.notes.id}/complete`)
          .set(me)
          .expect(200)
      ).body.data,
    ).toMatchObject({ lessonCompleted: true });
    expect(
      (
        await http
          .post(`${learn(c.slug)}/lessons/${c.speed.id}/complete`)
          .set(me)
          .expect(409)
      ).body.code,
    ).toBe('LESSON_HAS_VIDEO');
    const file = (
      await http
        .get(`${learn(c.slug)}/media/${c.notesPdf}/url`)
        .set(me)
        .expect(200)
    ).body.data as { url: string };
    await http.get(file.url).expect(200);

    // Someone else's session is not theirs to report on.
    const other = await signUp('STUDENT');
    await http
      .post(`${learn(c.slug)}/sessions/${ticket.sessionId}/heartbeat`)
      .set(as(other.token))
      .send({ positionSeconds: 1, ranges: [] })
      .expect(404);

    // Removing a lesson removes its progress.
    const rows = () =>
      owner.pool.query(`select count(*)::int as n from lesson_progress where lesson_id = $1`, [
        c.speed.id,
      ]);
    expect((await rows()).rows[0].n).toBe(1);
    await http.delete(`${api}/lessons/${c.speed.id}`).set(c.teacher.headers).expect(200);
    expect((await rows()).rows[0].n).toBe(0);
  });

  it("lets the teacher's team preview every lesson without counting it", async () => {
    const c = await liveCourse();
    const me = as(c.teacher.token);
    const page = (
      await http
        .get(`${learn(c.slug)}/lessons/${c.force.id}`)
        .set(me)
        .expect(200)
    ).body.data as LearnLesson;
    expect(page.preview).toBe(true);
    expect(page.outline[0].lessons.map((l) => l.title)).toEqual([
      'Speed',
      'Force',
      'Notes',
      'Secret',
    ]);
    await http
      .get(`${learn(c.slug)}/lessons/${c.secret.id}`)
      .set(me)
      .expect(200);
    const ticket = (
      await http
        .post(`${learn(c.slug)}/media/${c.forceVideo}/play`)
        .set(me)
        .expect(200)
    ).body.data as PlayTicket;
    await age(ticket.sessionId, 60);
    await http
      .post(`${learn(c.slug)}/sessions/${ticket.sessionId}/heartbeat`)
      .set(me)
      .send({ positionSeconds: 30, ranges: [[0, 30]] })
      .expect(200);
    const progress = await owner.pool.query(
      `select count(*)::int as n from lesson_progress where user_id = $1`,
      [c.teacher.userId],
    );
    expect(progress.rows[0].n).toBe(0);
    const sessions = await owner.pool.query(
      `select is_staff, watched_seconds from watch_sessions where id = $1`,
      [ticket.sessionId],
    );
    expect(sessions.rows[0]).toMatchObject({ is_staff: true, watched_seconds: 30 });
  });

  it('marks videos when the teacher asks, counts watchers, and offers where to continue', async () => {
    const c = await liveCourse();
    const student = await signUp('STUDENT');
    const me = as(student.token);
    const play = async () =>
      (
        await http
          .post(`${learn(c.slug)}/media/${c.speedVideo}/play`)
          .set(me)
          .expect(200)
      ).body.data as PlayTicket;

    // Off by default; only the team may turn it on.
    expect((await play()).watermark).toBeNull();
    expect(
      (await http.get(`${api}/video-settings`).set(c.teacher.headers).expect(200)).body.data,
    ).toEqual({ watermark: false, singleStream: false });
    await http
      .put(`${api}/video-settings`)
      .set(me)
      .send({ watermark: true, singleStream: false })
      .expect(400);
    await http
      .put(`${api}/video-settings`)
      .set(c.teacher.headers)
      .send({ watermark: true, singleStream: false })
      .expect(200);
    const ticket = await play();
    expect(ticket.watermark).toMatch(/^User \d+ · use\*\*\*@example\.com$/);
    const audit = await owner.pool.query(
      `select count(*)::int as n from audit_logs where action = 'workspace.settings.video' and entity_id = $1`,
      [c.teacher.workspaceId],
    );
    expect(audit.rows[0].n).toBe(1);

    // Nothing to continue yet; then the lesson in progress; then the next one once it is done.
    const next = async () =>
      (await http.get('/api/v1/learn/continue').set(me).expect(200)).body.data as ContinueItem[];
    expect(await next()).toEqual([]);
    const beat = (ranges: [number, number][]) =>
      http
        .post(`${learn(c.slug)}/sessions/${ticket.sessionId}/heartbeat`)
        .set(me)
        .send({ positionSeconds: ranges.at(-1)![1], ranges })
        .expect(200);
    await age(ticket.sessionId, 40);
    await beat([[0, 50]]);
    expect(await next()).toEqual([
      expect.objectContaining({
        teacher: { slug: c.slug, name: 'Physics with Mr. Hany' },
        course: { id: c.course.id, title: 'Physics' },
        lesson: { id: c.speed.id, title: 'Speed', percent: 50 },
        done: 0,
        total: 2,
      }),
    ]);
    await age(ticket.sessionId, 40);
    await beat([[50, 95]]);
    expect(await next()).toEqual([
      expect.objectContaining({ lesson: { id: c.notes.id, title: 'Notes', percent: 0 }, done: 1 }),
    ]);

    const stats = (
      await http.get(`${api}/courses/${c.course.id}/watch-stats`).set(c.teacher.headers).expect(200)
    ).body.data as LessonWatchStats[];
    expect(stats).toEqual([{ lessonId: c.speed.id, watchers: 1, completed: 1 }]);

    // Another student sees nothing of this one.
    const other = await signUp('STUDENT');
    expect(
      (await http.get('/api/v1/learn/continue').set(as(other.token)).expect(200)).body.data,
    ).toEqual([]);
  });

  it('plays one video at a time when the teacher asks for it', async () => {
    const c = await liveCourse();
    const student = await signUp('STUDENT');
    const play = async (token: string) =>
      (
        await http
          .post(`${learn(c.slug)}/media/${c.speedVideo}/play`)
          .set(as(token))
          .expect(200)
      ).body.data as PlayTicket;
    const beat = async (ticket: PlayTicket, token: string) =>
      (
        (
          await http
            .post(`${learn(c.slug)}/sessions/${ticket.sessionId}/heartbeat`)
            .set(as(token))
            .send({ positionSeconds: 5, ranges: [[0, 5]] })
            .expect(200)
        ).body.data as HeartbeatResult
      ).takenOver;

    // Off: two at once are fine.
    const first = await play(student.token);
    const second = await play(student.token);
    expect(await beat(first, student.token)).toBe(false);

    await http
      .put(`${api}/video-settings`)
      .set(c.teacher.headers)
      .send({ watermark: false, singleStream: true })
      .expect(200);
    // The latest one keeps playing; "continue here" on the first makes it the latest.
    expect(await beat(first, student.token)).toBe(true);
    expect(await beat(second, student.token)).toBe(false);
    const again = await play(student.token);
    expect(await beat(second, student.token)).toBe(true);
    expect(await beat(again, student.token)).toBe(false);
    // The other one was closed a while ago: nothing to stop for.
    await age(again.sessionId, 60);
    expect(await beat(second, student.token)).toBe(false);

    // Other students and the team are never affected.
    const other = await signUp('STUDENT');
    const theirs = await play(other.token);
    await play(student.token);
    expect(await beat(theirs, other.token)).toBe(false);
    const staff = await play(c.teacher.token);
    await play(c.teacher.token);
    expect(await beat(staff, c.teacher.token)).toBe(false);
  });
});
