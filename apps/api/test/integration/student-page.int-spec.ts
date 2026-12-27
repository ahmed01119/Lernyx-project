import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttemptResult,
  AttemptView,
  CourseDetail,
  ExtraAttempt,
  HelpRequestSummary,
  NotificationPage,
  StudentExam,
  StudentNote,
  StudentPage,
} from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// The student's page over HTTP (M4.4b): who the student is and how far they got, the team's
// private notes, and extra attempts at an exam.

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
  id: `student-page-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('learning: the student page', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let owner: TestDatabase;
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
    await owner.pool.end();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.studentpage@example.com`;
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

  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const slug = `student-page-teacher-${next()}`;
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug })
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
    return { headers: as(teacher.token, workspaceId), workspaceId, ...teacher, slug };
  }

  const api = '/api/v1/workspace';

  /**
   * A course published 10 days ago with one lesson that has a ready video, and an exam of one
   * question that closed yesterday.
   */
  async function course() {
    const teacher = await teacherWorkspace();
    const { headers, workspaceId } = teacher;
    const c = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics, term one', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const base = `${api}/courses/${c.id}`;
    const unitId = (
      (await http.post(`${base}/units`).set(headers).send({ title: 'Motion' }).expect(201)).body
        .data as CourseDetail
    ).units[0].id;
    await http.post(`${base}/lessons`).set(headers).send({ unitId, title: 'Speed' }).expect(201);
    const built = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId, title: 'Motion quiz', kind: 'EXAM' })
        .expect(201)
    ).body.data as CourseDetail;
    const [lesson, item] = built.units[0].lessons;
    await http
      .post(`${api}/exams/${item.id}/questions`)
      .set(headers)
      .send({ kind: 'TRUE_FALSE', body: 'Speed can be negative.', points: 2, answer: false })
      .expect(201);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    const media = await owner.pool.query<{ id: string }>(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
       select $1, 'VIDEO', 'READY', 'LOCAL', 'x', 'speed.mp4', 'video/mp4', 1000, owner_user_id
       from workspaces where id = $1 returning id`,
      [workspaceId],
    );
    await owner.pool.query(
      `insert into lesson_media (workspace_id, lesson_id, media_asset_id, position) values ($1, $2, $3, 1)`,
      [workspaceId, lesson.id, media.rows[0].id],
    );
    await owner.pool.query(
      `update courses set publish_at = now() - interval '10 days' where id = $1`,
      [c.id],
    );
    return { teacher, course: c, lessonId: lesson.id, examId: item.id };
  }

  async function holder(
    c: Awaited<ReturnType<typeof course>>,
    opts: { daysAgo?: number; endsOn?: string | null } = {},
  ) {
    const student = await signUp('STUDENT');
    await http
      .post(`${api}/access`)
      .set(c.teacher.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: opts.endsOn ?? null,
      })
      .expect(201);
    if (opts.daysAgo) {
      await owner.pool.query(
        `update access_grants set created_at = now() - make_interval(days => $2) where student_user_id = $1`,
        [student.userId, opts.daysAgo],
      );
    }
    return { ...student, headers: as(student.token) };
  }

  async function member(workspaceId: string, permissions: string[]) {
    const user = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [workspaceId, user.userId, permissions],
    );
    return { ...user, headers: as(user.token, workspaceId) };
  }

  const bell = async (token: string) =>
    (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
      .body as NotificationPage;
  const learn = (slug: string) => `/api/v1/learn/t/${slug}`;

  it('shows a student of this teacher with their courses and progress, and nobody else', async () => {
    const c = await course();
    const { headers } = c.teacher;
    const student = await holder(c);
    await owner.pool.query(
      `insert into lesson_progress (user_id, lesson_id, workspace_id, course_id, percent, completed_at)
       values ($1, $2, $3, $4, 100, now())`,
      [student.userId, c.lessonId, c.teacher.workspaceId, c.course.id],
    );
    const page = (await http.get(`${api}/students/${student.userId}`).set(headers).expect(200)).body
      .data as StudentPage;
    expect(page.student).toMatchObject({ id: student.userId, email: student.email });
    expect(page.courses).toHaveLength(1);
    expect(page.courses[0]).toMatchObject({
      grant: { target: { kind: 'COURSE', id: c.course.id, title: 'Physics, term one' } },
      lessons: 1,
      finished: 1,
    });
    expect(page.lastWatchedAt).not.toBeNull();
    expect(page.books).toEqual([]);

    // Someone never given anything here is not a student of this teacher.
    const stranger = await signUp('STUDENT');
    const missing = await http.get(`${api}/students/${stranger.userId}`).set(headers).expect(404);
    expect(missing.body.code).toBe('STUDENT_NOT_FOUND');
    await http.get(`${api}/students/${stranger.userId}/notes`).set(headers).expect(404);
    // Another teacher does not see this one's student.
    const other = await teacherWorkspace();
    await http.get(`${api}/students/${student.userId}`).set(other.headers).expect(404);
    // A member without students.view cannot open the page.
    const helper = await member(c.teacher.workspaceId, ['support.ticket.view']);
    await http.get(`${api}/students/${student.userId}`).set(helper.headers).expect(403);
    // The help requests of the student, for the page.
    const asked = (
      await http.get(`${api}/help/students/${student.userId}`).set(helper.headers).expect(200)
    ).body.data as HelpRequestSummary[];
    expect(asked).toEqual([]);
  });

  it('keeps private notes the team writes, pins and deletes, hidden from the student', async () => {
    const c = await course();
    const { headers, workspaceId } = c.teacher;
    const student = await holder(c);
    const path = `${api}/students/${student.userId}/notes`;
    const reader = await member(workspaceId, ['students.view']);
    const writer = await member(workspaceId, ['students.view', 'students.notes.manage']);

    await http
      .post(path)
      .set(reader.headers)
      .send({ body: 'Calls are better after 6' })
      .expect(403);
    await http.post(path).set(writer.headers).send({ body: '' }).expect(400);
    const first = (
      await http
        .post(path)
        .set(writer.headers)
        .send({ body: 'Calls are better after 6' })
        .expect(201)
    ).body.data as StudentNote;
    const second = (
      await http
        .post(path)
        .set(headers)
        .send({ body: 'Father asked for a weekly call' })
        .expect(201)
    ).body.data as StudentNote;
    expect(first).toMatchObject({ pinned: false, editedAt: null, author: { id: writer.userId } });

    // Only the author changes the words.
    await http
      .patch(`${path}/${first.id}`)
      .set(headers)
      .send({ body: 'Changed by someone else' })
      .expect(404);
    const edited = (
      await http
        .patch(`${path}/${first.id}`)
        .set(writer.headers)
        .send({ body: 'Calls are better after 7' })
        .expect(200)
    ).body.data as StudentNote;
    expect(edited.body).toBe('Calls are better after 7');
    expect(edited.editedAt).not.toBeNull();

    // A pinned note comes first; anyone who reads the page sees them.
    await http.put(`${path}/${first.id}/pin`).set(headers).send({ pinned: true }).expect(200);
    let notes = (await http.get(path).set(reader.headers).expect(200)).body.data as StudentNote[];
    expect(notes.map((n) => [n.id, n.pinned])).toEqual([
      [first.id, true],
      [second.id, false],
    ]);

    // Deleting: the author or the teacher, nobody else.
    await http.delete(`${path}/${second.id}`).set(writer.headers).expect(404);
    await http.delete(`${path}/${first.id}`).set(headers).expect(204);
    notes = (await http.get(path).set(headers).expect(200)).body.data as StudentNote[];
    expect(notes.map((n) => n.id)).toEqual([second.id]);

    // Row-level security hides them from the student, even read straight from the database.
    const appDb = connect(inject('appDatabaseUrl'));
    const seen = async (userId: string, inWorkspace: string) => {
      const client = await appDb.pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `select set_config('app.user_id', $1, true), set_config('app.workspace_id', $2, true)`,
          [userId, inWorkspace],
        );
        return (await client.query(`select id from student_notes`)).rowCount;
      } finally {
        await client.query('rollback');
        client.release();
      }
    };
    try {
      expect(await seen(c.teacher.userId, workspaceId)).toBe(1);
      expect(await seen(student.userId, workspaceId)).toBe(0);
      expect(await seen(student.userId, '')).toBe(0);
    } finally {
      await appDb.pool.end();
    }
  });

  it('gives a student extra attempts with a closing time of their own, and tells them', async () => {
    const c = await course();
    const { headers } = c.teacher;
    const student = await holder(c);
    const L = learn(c.teacher.slug);
    const exam = `${api}/exams/${c.examId}/extra-attempts`;
    // One attempt, used.
    const used = (
      await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${L}/attempts/${used.id}/submit`).set(student.headers).expect(200);
    const refused = await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers);
    expect(refused.body.code).toBe('EXAM_ATTEMPTS_USED');
    // The exam closed yesterday.
    await owner.pool.query(
      `update exams set closes_at = now() - interval '1 day', reveal = 'AFTER_CLOSE' where lesson_id = $1`,
      [c.examId],
    );
    const give = (body: object, as = headers) => http.post(exam).set(as).send(body);
    const base = { studentId: student.userId, attempts: 1, reason: 'Was ill on the day' };

    // A closed exam needs a closing time of the student's own.
    expect((await give({ ...base, closesAt: null }).expect(409)).body.code).toBe(
      'EXTRA_ATTEMPT_NEEDS_CLOSE',
    );
    // Not for someone who does not hold the course.
    const stranger = await signUp('STUDENT');
    const until = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(
      (await give({ ...base, studentId: stranger.userId, closesAt: until }).expect(409)).body.code,
    ).toBe('EXTRA_ATTEMPT_NOT_HELD');
    // Not by a member without the right.
    const reader = await member(c.teacher.workspaceId, ['students.view']);
    await give({ ...base, closesAt: until }, reader.headers).expect(403);
    // Not more than ten for one exam.
    expect(
      (await give({ ...base, attempts: 6, closesAt: until }).expect(400)).body.code,
    ).toBeDefined();

    const given = (await give({ ...base, closesAt: until }).expect(201)).body.data as ExtraAttempt;
    expect(given).toMatchObject({
      exam: { id: c.examId, title: 'Motion quiz', courseId: c.course.id },
      attempts: 1,
      reason: 'Was ill on the day',
    });
    const told = (await bell(student.token)).data.find((n) => n.kind === 'EXTRA_ATTEMPT')!;
    expect(told).toMatchObject({
      params: { title: 'Motion quiz', attempts: 1 },
      link: `/t/${c.teacher.slug}/c/${c.course.id}/e/${c.examId}`,
    });

    // The student sees the exam open for them and starts again; another student does not.
    const page = (await http.get(`${L}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(page).toMatchObject({ state: 'OPEN', canStart: true });
    const other = await holder(c);
    const otherPage = (await http.get(`${L}/exams/${c.examId}`).set(other.headers).expect(200)).body
      .data as StudentExam;
    expect(otherPage.state).toBe('CLOSED');
    const again = (
      await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    // Right answers "after closing" wait for the student's own closing time.
    const result = (
      await http.post(`${L}/attempts/${again.id}/submit`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(result).toMatchObject({ revealed: false, revealAt: until });

    // The page lists what was given; the limit counts what came before.
    const list = (
      await http.get(`${api}/students/${student.userId}/extra-attempts`).set(headers).expect(200)
    ).body.data as ExtraAttempt[];
    expect(list.map((e) => e.id)).toEqual([given.id]);
    await give({ ...base, attempts: 5, closesAt: until }).expect(201);
    const limit = await give({ ...base, attempts: 5, closesAt: until }).expect(409);
    expect(limit.body).toMatchObject({ code: 'EXTRA_ATTEMPT_LIMIT', limit: 10, left: 4 });
  });

  it('refuses another try once the student saw the right answers', async () => {
    const c = await course();
    const student = await holder(c);
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score, answers_seen_at)
       values ($1, $2, $3, 1, '{}', '{}', now(), 0, 2, now())`,
      [c.teacher.workspaceId, c.examId, student.userId],
    );
    const res = await http
      .post(`${api}/exams/${c.examId}/extra-attempts`)
      .set(c.teacher.headers)
      .send({ studentId: student.userId, attempts: 1, closesAt: null, reason: 'Retry' })
      .expect(409);
    expect(res.body.code).toBe('EXTRA_ATTEMPT_ANSWERS_SEEN');
  });
});
