import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  HelpQueuePage,
  HelpRequestDetail,
  HelpRequestSummary,
  HelpUpdates,
  SavedReply,
  NotificationPage,
  AttemptView,
  CourseDetail,
  ExamDetail,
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
import { sql } from 'drizzle-orm';
import { HelpWatch } from '../../src/modules/support/application/help-watch.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Help requests over HTTP (M4.3): asking about a lesson, an exam or one of its questions, the
// team's queue and answers, the open limit, isolation, and the worker's timers.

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
  id: `help-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('support: help requests', () => {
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
    const identifier = `user${n}.help@example.com`;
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
    const slug = `help-teacher-${next()}`;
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
    return { headers: as(teacher.token, workspaceId), workspaceId, token: teacher.token, slug };
  }

  const api = '/api/v1/workspace';
  const learn = (slug: string) => `/api/v1/learn/t/${slug}`;

  const questions = [
    {
      kind: 'SINGLE',
      body: 'What is the unit of speed?',
      points: 2,
      options: [
        { body: 'm/s', isCorrect: true },
        { body: 'kg', isCorrect: false },
      ],
    },
    {
      kind: 'MULTIPLE',
      body: 'Which are vectors?',
      points: 3,
      options: [
        { body: 'Velocity', isCorrect: true },
        { body: 'Mass', isCorrect: false },
        { body: 'Force', isCorrect: true },
      ],
    },
    { kind: 'TRUE_FALSE', body: 'Speed can be negative.', points: 1, answer: false },
    { kind: 'ESSAY', body: 'Explain inertia.', points: 4, explanation: 'Resisting change.' },
  ];

  /**
   * A live course with a lesson and an exam of four questions (10 points), and the given settings.
   */
  async function liveExam(settings: Record<string, unknown> = {}, withQuestions = true) {
    const teacher = await teacherWorkspace();
    const { headers } = teacher;
    const course = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics, term one', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const base = `${api}/courses/${course.id}`;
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
    let exam = (await http.get(`${api}/exams/${item.id}`).set(headers).expect(200)).body
      .data as ExamDetail;
    if (withQuestions) {
      for (const q of questions) {
        exam = (
          await http.post(`${api}/exams/${item.id}/questions`).set(headers).send(q).expect(201)
        ).body.data as ExamDetail;
      }
    }
    exam = (
      await http
        .patch(`${api}/exams/${item.id}`)
        .set(headers)
        .send({
          version: exam.version,
          title: 'Motion quiz',
          instructions: '',
          durationMinutes: null,
          opensAt: null,
          closesAt: null,
          maxAttempts: 1,
          shuffleQuestions: false,
          shuffleOptions: false,
          reveal: 'ON_REQUEST',
          ...settings,
        })
        .expect(200)
    ).body.data as ExamDetail;
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    return { teacher, course, lesson, exam, examId: item.id };
  }

  async function grant(headers: Record<string, string>, email: string, courseId: string) {
    await http
      .post(`${api}/access`)
      .set(headers)
      .send({ identifier: email, target: { kind: 'COURSE', id: courseId }, endsOn: null })
      .expect(201);
  }

  /** A student holding the course. */
  async function holder(c: Awaited<ReturnType<typeof liveExam>>) {
    const student = await signUp('STUDENT');
    await grant(c.teacher.headers, student.email, c.course.id);
    return { ...student, headers: as(student.token) };
  }

  /** Right answers to the first three questions, and a written answer to the fourth. */
  function rightAnswers(view: AttemptView) {
    const q = (i: number) => view.questions.find((x) => x.body === questions[i].body)!;
    const option = (i: number, body: string) => q(i).options.find((o) => o.body === body)!.id;
    return [
      { questionId: q(0).id, optionIds: [option(0, 'm/s')] },
      { questionId: q(1).id, optionIds: [option(1, 'Velocity'), option(1, 'Force')] },
      { questionId: q(2).id, answer: false },
      { questionId: q(3).id, text: 'A body keeps its state of motion.' },
    ];
  }

  const picture = () =>
    sharp({ create: { width: 60, height: 40, channels: 3, background: '#3366ff' } })
      .png()
      .toBuffer();

  /** Sends a request as `multipart/form-data`, as the web app does. */
  async function ask(
    slug: string,
    token: string,
    fields: Record<string, string>,
    withPicture = false,
  ) {
    let req = http.post(`${learn(slug)}/help`).set(as(token));
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    if (withPicture) req = req.attach('picture', await picture(), 'p.png');
    return req;
  }

  const bell = async (token: string) =>
    (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
      .body as NotificationPage;

  /** A finished attempt with right answers to the first three questions. */
  async function finished(
    c: Awaited<ReturnType<typeof liveExam>>,
    student: { headers: Record<string, string> },
  ) {
    const path = learn(c.teacher.slug);
    const view = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: rightAnswers(view) })
      .expect(200);
    await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200);
    return view;
  }

  it('asks about a lesson with a picture; the team answers and closes it', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const fields = { kind: 'LESSON', lessonId: c.lesson.id, body: 'I did not get minute 12.' };

    // Only someone who may watch the lesson asks about it; the team does not ask its own teacher.
    const stranger = await signUp('STUDENT');
    expect((await ask(c.teacher.slug, stranger.token, fields)).status).toBe(404);
    const staff = await ask(c.teacher.slug, c.teacher.token, fields);
    expect(staff.status, JSON.stringify(staff.body)).toBe(403);
    expect(staff.body.code).toBe('HELP_STAFF');
    // Not a picture.
    const bad = await http
      .post(`${learn(c.teacher.slug)}/help`)
      .set(as(student.token))
      .field('kind', 'LESSON')
      .field('lessonId', c.lesson.id)
      .field('body', 'x')
      .attach('picture', Buffer.from('%PDF-1.7 not a picture'), 'a.pdf');
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('HELP_PICTURE_INVALID');

    const asked = await ask(c.teacher.slug, student.token, fields, true);
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const request1 = asked.body.data as HelpRequestDetail;
    expect(request1).toMatchObject({
      status: 'NEW',
      about: { kind: 'LESSON', courseId: c.course.id, lessonId: c.lesson.id, attemptId: null },
      preview: 'I did not get minute 12.',
      workspace: { slug: c.teacher.slug, name: 'Physics with Mr. Hany' },
      messages: 1,
    });
    expect(request1.thread).toEqual([
      expect.objectContaining({ fromTeam: false, hasPicture: true, body: fields.body }),
    ]);
    // The picture is no file of the teacher's storage (D91).
    const files = await owner.pool.query(
      `select count(*)::int as n from media_assets where workspace_id = $1`,
      [c.teacher.workspaceId],
    );
    expect(files.rows[0].n).toBe(0);

    // The team hears about it and sees it in its queue.
    expect((await bell(c.teacher.token)).data[0]).toMatchObject({
      kind: 'HELP_WAITING',
      link: `/w/${c.teacher.slug}/help`,
    });
    const queue = (await http.get(`${api}/help`).set(c.teacher.headers).expect(200))
      .body as HelpQueuePage;
    expect(queue).toMatchObject({ total: 1, waiting: 1 });
    expect(queue.data[0]).toMatchObject({ id: request1.id, student: { id: student.userId } });
    expect(
      (await http.get(`${api}/help/summary`).set(c.teacher.headers).expect(200)).body.data,
    ).toEqual({ waiting: 1 });
    const pictureUrl = `${api}/help/${request1.id}/messages/${request1.thread[0].id}/picture`;
    expect(
      (await http.get(pictureUrl).set(c.teacher.headers).expect(200)).body.data.url,
    ).toBeTruthy();
    await http
      .get(`/api/v1/me/help/${request1.id}/messages/${request1.thread[0].id}/picture`)
      .set(as(student.token))
      .expect(200);
    // Another student sees nothing, and a student is no member of the team's routes.
    await http.get(`/api/v1/me/help/${request1.id}`).set(as(stranger.token)).expect(404);
    await http.get(`${api}/help`).set(as(student.token, c.teacher.workspaceId)).expect(404);

    // The team answers: the student hears about it, the request waits for them.
    const answered = (
      await http
        .post(`${api}/help/${request1.id}/replies`)
        .set(c.teacher.headers)
        .field('body', 'Watch it again from minute 10.')
        .expect(200)
    ).body.data as HelpRequestDetail;
    expect(answered).toMatchObject({ status: 'ANSWERED', messages: 2 });
    expect(answered.thread[1]).toMatchObject({ fromTeam: true, hasPicture: false });
    expect((await bell(student.token)).data[0]).toMatchObject({
      kind: 'HELP_REPLIED',
      link: `/learn/help/${request1.id}`,
      params: { title: c.lesson.title },
    });

    // The student replies: it waits for the team again.
    const replied = (
      await http
        .post(`/api/v1/me/help/${request1.id}/replies`)
        .set(as(student.token))
        .field('body', 'Thanks, one more thing.')
        .expect(200)
    ).body.data as HelpRequestDetail;
    expect(replied.status).toBe('NEW');

    // An open conversation asks for what is new only.
    const fresh = (
      await http
        .get(`${api}/help/${request1.id}/updates?after=2`)
        .set(c.teacher.headers)
        .expect(200)
    ).body.data as HelpUpdates;
    expect(fresh).toMatchObject({ status: 'NEW', messages: 3 });
    expect(fresh.thread.map((m) => m.body)).toEqual(['Thanks, one more thing.']);
    const quietNow = (
      await http
        .get(`/api/v1/me/help/${request1.id}/updates?after=3`)
        .set(as(student.token))
        .expect(200)
    ).body.data as HelpUpdates;
    expect(quietNow).toMatchObject({ status: 'NEW', messages: 3, thread: [] });
    await http
      .get(`/api/v1/me/help/${request1.id}/updates?after=0`)
      .set(as(stranger.token))
      .expect(404);

    // Closed: final for both sides.
    const closed = (
      await http.post(`${api}/help/${request1.id}/close`).set(c.teacher.headers).expect(200)
    ).body.data as HelpRequestDetail;
    expect(closed).toMatchObject({ status: 'CLOSED', closedByTimer: false });
    const late = await http
      .post(`/api/v1/me/help/${request1.id}/replies`)
      .set(as(student.token))
      .field('body', 'Hello?');
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('HELP_CLOSED');
    const audit = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where entity_id = $1 order by occurred_at`,
      [request1.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'support.ticket.reply',
      'support.ticket.close',
    ]);
  });

  it('asks about a question once its review shows, and keeps to three open requests', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const view = await finished(c, student);
    const q = (i: number) => view.questions.find((x) => x.body === questions[i].body)!;

    // Before the review shows, the exam may be asked about, not one of its questions.
    const hidden = await ask(c.teacher.slug, student.token, {
      kind: 'QUESTION',
      attemptId: view.id,
      questionId: q(0).id,
      body: 'Why?',
    });
    expect(hidden.status).toBe(409);
    expect(hidden.body.code).toBe('HELP_QUESTION_HIDDEN');
    const exam = await ask(c.teacher.slug, student.token, {
      kind: 'EXAM',
      attemptId: view.id,
      body: 'How was it marked?',
    });
    expect(exam.status, JSON.stringify(exam.body)).toBe(201);
    expect((exam.body.data as HelpRequestDetail).about).toMatchObject({
      kind: 'EXAM',
      lessonId: c.examId,
      title: 'Motion quiz',
      attemptId: view.id,
      question: null,
    });
    // Another student cannot ask about this attempt.
    const other = await holder(c);
    expect(
      (await ask(c.teacher.slug, other.token, { kind: 'EXAM', attemptId: view.id, body: 'x' }))
        .status,
    ).toBe(404);

    await http
      .post(`${learn(c.teacher.slug)}/attempts/${view.id}/answers-request`)
      .set(student.headers)
      .expect(200);
    const single = (
      await ask(c.teacher.slug, student.token, {
        kind: 'QUESTION',
        attemptId: view.id,
        questionId: q(0).id,
        body: 'Why m/s?',
      })
    ).body.data as HelpRequestDetail;
    expect(single.about.question).toEqual({
      number: view.questions.indexOf(q(0)) + 1,
      kind: 'SINGLE',
      body: questions[0].body,
      mine: 'm/s',
      right: 'm/s',
      earned: 2,
      points: 2,
    });
    const tf = (
      await ask(c.teacher.slug, student.token, {
        kind: 'QUESTION',
        attemptId: view.id,
        questionId: q(2).id,
        body: 'Really?',
      })
    ).body.data as HelpRequestDetail;
    expect(tf.about.question).toMatchObject({ kind: 'TRUE_FALSE', mine: 'false', right: 'false' });

    // Three are open: a fourth waits until one closes.
    const fourth = { kind: 'LESSON', lessonId: c.lesson.id, body: 'And this lesson?' };
    const refused = await ask(c.teacher.slug, student.token, fourth);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'HELP_OPEN_LIMIT', limit: 3 });
    await http.post(`/api/v1/me/help/${single.id}/close`).set(as(student.token)).expect(200);
    expect((await ask(c.teacher.slug, student.token, fourth)).status).toBe(201);

    const mine = (await http.get('/api/v1/me/help').set(as(student.token)).expect(200)).body
      .data as HelpRequestSummary[];
    expect(mine).toHaveLength(4);
    expect(mine.every((m) => m.workspace.slug === c.teacher.slug && m.student === null)).toBe(true);
    expect(
      (await http.get(`${api}/help/courses`).set(c.teacher.headers).expect(200)).body.data,
    ).toEqual([{ id: c.course.id, title: 'Physics, term one' }]);
    // The team filters by status.
    const closedOnes = (
      await http.get(`${api}/help?status=CLOSED`).set(c.teacher.headers).expect(200)
    ).body as HelpQueuePage;
    expect(closedOnes.data.map((r) => r.id)).toEqual([single.id]);
  });

  it('closes a request the student left for a week, and deletes old pictures', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const asked = (
      await ask(
        c.teacher.slug,
        student.token,
        { kind: 'LESSON', lessonId: c.lesson.id, body: 'Help' },
        true,
      )
    ).body.data as HelpRequestDetail;
    await http
      .post(`${api}/help/${asked.id}/replies`)
      .set(c.teacher.headers)
      .field('body', 'Here you are.')
      .expect(200);
    const watch = app.get(HelpWatch, { strict: false });

    // Not yet a week.
    await watch.run();
    expect(
      (await http.get(`/api/v1/me/help/${asked.id}`).set(as(student.token))).body.data.status,
    ).toBe('ANSWERED');
    await owner.pool.query(
      `update tickets set answered_at = now() - interval '8 days' where id = $1`,
      [asked.id],
    );
    await watch.run();
    const quiet = (await http.get(`/api/v1/me/help/${asked.id}`).set(as(student.token))).body
      .data as HelpRequestDetail;
    expect(quiet).toMatchObject({ status: 'CLOSED', closedByTimer: true });
    expect(quiet.thread[0].hasPicture).toBe(true);
    const closedLine = (await http.get(`${api}/help/${asked.id}`).set(c.teacher.headers)).body
      .data as HelpRequestDetail;
    expect(closedLine.events.at(-1)).toMatchObject({ kind: 'CLOSED', actor: null });

    await owner.pool.query(
      `update tickets set closed_at = now() - interval '181 days' where id = $1`,
      [asked.id],
    );
    await watch.run();
    const old = (await http.get(`/api/v1/me/help/${asked.id}`).set(as(student.token))).body
      .data as HelpRequestDetail;
    expect(old.thread[0]).toMatchObject({ hasPicture: false, body: 'Help' });
    await http
      .get(`/api/v1/me/help/${asked.id}/messages/${old.thread[0].id}/picture`)
      .set(as(student.token))
      .expect(404);
  });

  it('the team takes, gives and hands over requests; its notes stay with the team', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const ws = c.teacher.workspaceId;
    const teacherId = (
      await owner.pool.query<{ user_id: string }>(
        `select user_id from workspace_members where workspace_id = $1 and is_owner`,
        [ws],
      )
    ).rows[0].user_id;
    /** A member with these permissions, added straight to the team. */
    async function member(permissions: string[]) {
      const user = await signUp('STUDENT');
      await owner.pool.query(
        `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
        [ws, user.userId, permissions],
      );
      return { ...user, headers: as(user.token, ws) };
    }
    const answerer = ['support.ticket.view', 'support.ticket.reply'];
    const a = await member(answerer);
    const b = await member(answerer);
    const supervisor = await member([...answerer, 'support.ticket.assign']);
    await app.get(RedisService).client.flushall();

    const asked = (
      await ask(c.teacher.slug, student.token, {
        kind: 'LESSON',
        lessonId: c.lesson.id,
        body: 'Why is velocity a vector?',
      })
    ).body.data as HelpRequestDetail;
    const path = `${api}/help/${asked.id}`;
    const detail = async (headers: Record<string, string>) =>
      (await http.get(path).set(headers).expect(200)).body.data as HelpRequestDetail;

    // Whom it can be given to: those who answer, the teacher first.
    const members = (await http.get(`${api}/help/members`).set(a.headers).expect(200)).body.data;
    expect(members[0]).toMatchObject({ id: teacherId, isOwner: true });
    expect(members.map((m: { id: string }) => m.id)).toEqual(
      expect.arrayContaining([a.userId, b.userId, supervisor.userId]),
    );

    // A takes it; B cannot take it from them; the supervisor gives it to B.
    const taken = (await http.post(`${path}/claim`).set(a.headers).expect(200)).body
      .data as HelpRequestDetail;
    expect(taken.assignee).toMatchObject({ id: a.userId });
    expect(taken.events).toMatchObject([
      { kind: 'CLAIMED', actor: 'User ' + a.email.match(/\d+/)![0] },
    ]);
    const mineTab = (await http.get(`${api}/help?status=MINE`).set(a.headers).expect(200))
      .body as HelpQueuePage;
    expect(mineTab).toMatchObject({ total: 1, mine: 1 });
    const takenAgain = await http.post(`${path}/claim`).set(b.headers);
    expect(takenAgain.status).toBe(409);
    expect(takenAgain.body.code).toBe('HELP_TAKEN');
    await http.post(`${path}/assign`).set(a.headers).send({ userId: b.userId }).expect(403);
    const wrong = await http
      .post(`${path}/assign`)
      .set(supervisor.headers)
      .send({ userId: student.userId });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('HELP_ASSIGNEE_INVALID');
    const given = (
      await http
        .post(`${path}/assign`)
        .set(supervisor.headers)
        .send({ userId: b.userId })
        .expect(200)
    ).body.data as HelpRequestDetail;
    expect(given.assignee?.id).toBe(b.userId);
    expect(given.events.at(-1)).toMatchObject({ kind: 'ASSIGNED' });
    expect((await bell(b.token)).data[0]).toMatchObject({
      kind: 'HELP_ASSIGNED',
      link: `/w/${c.teacher.slug}/help/${asked.id}`,
    });

    // B leaves a note: the team reads it, the student never does, even inside the teacher's scope.
    const noted = (
      await http
        .post(`${path}/notes`)
        .set(b.headers)
        .send({ body: 'Called him on WhatsApp.' })
        .expect(200)
    ).body.data as HelpRequestDetail;
    expect(noted.thread.at(-1)).toMatchObject({ internal: true, fromTeam: true });
    expect(noted.status).toBe('NEW');
    const seen = (await http.get(`/api/v1/me/help/${asked.id}`).set(as(student.token))).body
      .data as HelpRequestDetail;
    expect(seen.thread.map((m) => m.body)).toEqual(['Why is velocity a vector?']);
    expect(seen).toMatchObject({ events: [], assignee: null });
    const polled = (
      await http.get(`/api/v1/me/help/${asked.id}/updates?after=0&events=0`).set(as(student.token))
    ).body.data as HelpUpdates;
    expect(polled.thread.some((m) => m.internal)).toBe(false);
    const inScope = await app
      .get(DatabaseService)
      .transaction(
        async (tx) =>
          (await tx.execute(
            sql`select count(*)::int as n from ticket_messages where ticket_id = ${asked.id}`,
          )) as unknown as { rows: { n: number }[] },
        { workspaceId: ws, userId: student.userId },
      );
    expect(inScope.rows[0].n).toBe(1);

    // A student's reply now tells B alone.
    await http
      .post(`/api/v1/me/help/${asked.id}/replies`)
      .set(as(student.token))
      .field('body', 'Any news?')
      .expect(200);
    expect((await bell(b.token)).data.map((n) => n.kind)).toContain('HELP_WAITING');

    // B hands it over to the teacher with a note; the student sees it went to the teacher.
    const handed = (
      await http.post(`${path}/escalate`).set(b.headers).send({ note: 'Needs you.' }).expect(200)
    ).body.data as HelpRequestDetail;
    expect(handed).toMatchObject({ escalated: true, assignee: { id: teacherId } });
    expect(handed.thread.at(-1)).toMatchObject({ internal: true, body: 'Needs you.' });
    expect((await bell(c.teacher.token)).data[0]).toMatchObject({ kind: 'HELP_ESCALATED' });
    await http.post(`${path}/escalate`).set(c.teacher.headers).send({}).expect(403);
    const studentView = (await http.get(`/api/v1/me/help/${asked.id}`).set(as(student.token))).body
      .data as HelpRequestDetail;
    expect(studentView).toMatchObject({
      escalated: true,
      events: [{ kind: 'ESCALATED', actor: null, target: null }],
    });
    expect(studentView.thread.some((m) => m.internal)).toBe(false);

    // The teacher answers and closes; the history shows each step.
    await http
      .post(`${path}/replies`)
      .set(c.teacher.headers)
      .field('body', 'Direction.')
      .expect(200);
    await http.post(`${path}/close`).set(c.teacher.headers).expect(200);
    const done = await detail(c.teacher.headers);
    expect(done.assignee?.id).toBe(teacherId);
    expect(done.events.map((e) => e.kind)).toEqual(['CLAIMED', 'ASSIGNED', 'ESCALATED', 'CLOSED']);
    const audit = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where entity_id = $1 order by occurred_at`,
      [asked.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'support.ticket.assign',
      'support.ticket.assign',
      'support.ticket.escalate',
      'support.ticket.reply',
      'support.ticket.close',
    ]);
    await http.post(`${path}/claim`).set(a.headers).expect(409);

    // The first to answer a free request takes it.
    const second = (
      await ask(c.teacher.slug, student.token, {
        kind: 'LESSON',
        lessonId: c.lesson.id,
        body: 'And acceleration?',
      })
    ).body.data as HelpRequestDetail;
    const answered = (
      await http
        .post(`${api}/help/${second.id}/replies`)
        .set(a.headers)
        .field('body', 'Also a vector.')
        .expect(200)
    ).body.data as HelpRequestDetail;
    expect(answered.assignee?.id).toBe(a.userId);
    expect(answered.events).toMatchObject([{ kind: 'CLAIMED' }]);
  });

  it('keeps saved replies for the team and shows the past requests of a student', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const ws = c.teacher.workspaceId;
    const answerer = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [ws, answerer.userId, ['support.ticket.view', 'support.ticket.reply']],
    );
    await app.get(RedisService).client.flushall();
    const a = as(answerer.token, ws);
    const base = `${api}/saved-replies`;

    // The teacher keeps them; an assistant who only answers reads them.
    const saved = (
      await http
        .post(base)
        .set(c.teacher.headers)
        .send({ title: ' Greeting ', body: 'Hi {name}, watch minute 10 again.' })
        .expect(201)
    ).body.data as SavedReply;
    expect(saved).toMatchObject({ title: 'Greeting' });
    await http.post(base).set(a).send({ title: 'Mine', body: 'x' }).expect(403);
    await http.patch(`${base}/${saved.id}`).set(a).send({ title: 'x', body: 'x' }).expect(403);
    const list = (await http.get(base).set(a).expect(200)).body.data as SavedReply[];
    expect(list.map((r) => r.title)).toEqual(['Greeting']);
    const changed = (
      await http
        .patch(`${base}/${saved.id}`)
        .set(c.teacher.headers)
        .send({ title: 'Greeting', body: 'Hello {name}.' })
        .expect(200)
    ).body.data as SavedReply;
    expect(changed.body).toBe('Hello {name}.');
    // Another teacher's team sees none of them.
    const other = await teacherWorkspace();
    expect((await http.get(base).set(other.headers).expect(200)).body.data).toEqual([]);
    await http.delete(`${base}/${saved.id}`).set(other.headers).expect(404);
    // The limit.
    await owner.pool.query(
      `insert into canned_responses (workspace_id, title, body, created_by_user_id, updated_by_user_id)
       select $1, 'r' || g, 'b', m.user_id, m.user_id
       from generate_series(1, 99) g, workspace_members m where m.workspace_id = $1 and m.is_owner`,
      [ws],
    );
    const full = await http
      .post(base)
      .set(c.teacher.headers)
      .send({ title: 'One more', body: 'b' });
    expect(full.status).toBe(409);
    expect(full.body.code).toBe('SAVED_REPLY_LIMIT');
    await http.delete(`${base}/${saved.id}`).set(c.teacher.headers).expect(204);
    await http.delete(`${base}/${saved.id}`).set(c.teacher.headers).expect(404);
    const audit = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where entity_id = $1 order by occurred_at`,
      [saved.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'support.saved_reply.save',
      'support.saved_reply.save',
      'support.saved_reply.delete',
    ]);

    // Past requests: the student's others with this teacher, not the one open.
    const fields = (body: string) => ({ kind: 'LESSON', lessonId: c.lesson.id, body });
    const first = (await ask(c.teacher.slug, student.token, fields('First'))).body
      .data as HelpRequestDetail;
    await http.post(`/api/v1/me/help/${first.id}/close`).set(as(student.token)).expect(200);
    const second = (await ask(c.teacher.slug, student.token, fields('Second'))).body
      .data as HelpRequestDetail;
    const elsewhere = await holder(c);
    await ask(c.teacher.slug, elsewhere.token, fields('Not his'));
    const seen = (await http.get(`${api}/help/${second.id}`).set(a).expect(200)).body
      .data as HelpRequestDetail;
    expect(seen.others).toBe(1);
    const others = (await http.get(`${api}/help/${second.id}/others`).set(a).expect(200)).body
      .data as HelpRequestSummary[];
    expect(others.map((r) => r.id)).toEqual([first.id]);
    expect(
      (
        (await http.get(`/api/v1/me/help/${second.id}`).set(as(student.token))).body
          .data as HelpRequestDetail
      ).others,
    ).toBe(0);
    await http.get(`${api}/help/${second.id}/others`).set(other.headers).expect(404);
  });
});
