import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttemptView,
  CourseDetail,
  ExamDetail,
  HelpRequestDetail,
  ReplyDraft,
  ReplyDraftsState,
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
  REPLY_WRITER,
  type ReplyBrief,
  type ReplyOutcome,
  type ReplyWriter,
} from '../../src/modules/support/application/reply-writer.port.js';
import { AiNotSent } from '../../src/modules/ai/application/ai-cost.js';
import { ENV } from '../../src/config/config.module.js';
import type { Env } from '../../src/config/env.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Answers to help requests drafted with AI (M10.3b, D121). The AI is a stand-in here; nothing
// leaves the test.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const usage = { inputTokens: 3000, outputTokens: 1000, costMicros: 32_000 };
const says =
  (reply: string, ownKnowledge = false) =>
  (): Promise<ReplyOutcome> =>
    Promise.resolve({ state: 'DONE', reply, ownKnowledge, usage });

/** The AI as the test wants it: what it was sent, and what it answers. */
class FakeWriter implements ReplyWriter {
  readonly model = 'fake';
  readonly briefs: ReplyBrief[] = [];
  price = 100_000;
  answer: () => Promise<ReplyOutcome> = says('Velocity has a direction.');
  ceiling() {
    return this.price;
  }
  write(brief: ReplyBrief) {
    this.briefs.push(brief);
    return this.answer();
  }
}

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'kitab-el-fizya-2026';
const device = (n: number) => ({
  id: `reply-draft-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('support: replies drafted with AI', () => {
  const writer = new FakeWriter();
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
      AI_MODE: 'sample',
    });
    otp = new Capture<OtpMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(REPLY_WRITER)
      .useValue(writer)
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
    writer.briefs.length = 0;
    writer.price = 100_000;
    writer.answer = says('Velocity has a direction.');
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.replydrafts@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: accountType === 'STUDENT' ? `Mariam Student${n}` : `Hany Teacher${n}`,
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
    const slug = `answers-teacher-${next()}`;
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
       select $1, v.id, now() - interval '1 minute', now() + interval '1 month'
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

  /** Sends a request as `multipart/form-data`, as the web app does. */
  async function ask(slug: string, token: string, fields: Record<string, string>) {
    let req = http.post(`${learn(slug)}/help`).set(as(token));
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return req;
  }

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

  type Headers = Record<string, string>;
  const drafts = `${api}/reply-drafts`;
  const turn = (headers: Headers, enabled: boolean) =>
    http.put(`${drafts}/switch`).set(headers).send({ enabled });
  const draft = (headers: Headers, id: string) => http.post(`${drafts}/${id}`).set(headers);
  const state = async (headers: Headers) =>
    (await http.get(drafts).set(headers).expect(200)).body.data as ReplyDraftsState;

  /** A course whose teacher turned drafts on, and a student of it. */
  async function ready(settings: Record<string, unknown> = {}) {
    const c = await liveExam(settings);
    await turn(c.teacher.headers, true).expect(204);
    return { ...c, headers: c.teacher.headers, student: await holder(c) };
  }
  type Ready = Awaited<ReturnType<typeof ready>>;

  async function asked(c: Ready, fields: Record<string, string> = {}) {
    const res = await ask(c.teacher.slug, c.student.token, {
      kind: 'LESSON',
      lessonId: c.lesson.id,
      body: 'Why is speed not velocity?',
      ...fields,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { data: HelpRequestDetail }).data;
  }

  const reply = (headers: Headers, id: string, body: string, fromDraft?: boolean) => {
    const req = http.post(`${api}/help/${id}/replies`).set(headers).field('body', body);
    return fromDraft === undefined ? req : req.field('fromDraft', String(fromDraft));
  };

  /** Somebody of the team with these permissions. */
  async function member(workspaceId: string, permissions: string[]) {
    const user = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [workspaceId, user.userId, permissions],
    );
    await app.get(RedisService).client.flushall();
    return as(user.token, workspaceId);
  }

  it('drafts for the team, and only the team sends', async () => {
    const c = await ready();
    const request1 = await asked(c);
    writer.answer = says('Velocity has a direction. See you on 5 May at 7:30.', true);
    const made = (await draft(c.headers, request1.id).expect(200)).body.data as ReplyDraft;
    // The day and the hour were written nowhere: gaps.
    expect(made).toEqual({
      body: 'Velocity has a direction. See you on […] at […].',
      ownKnowledge: true,
      unseenPicture: false,
      unseenQuestion: false,
      left: 99,
    });
    const now = async () =>
      (await http.get(`/api/v1/me/help/${request1.id}`).set(c.student.headers).expect(200)).body
        .data as HelpRequestDetail;
    expect(await now()).toMatchObject({ status: 'NEW', messages: 1 });

    await reply(c.headers, request1.id, 'Velocity has a direction.', true).expect(200);
    const seen = await now();
    expect(seen.thread).toHaveLength(2);
    // The student is not told; the activity log is.
    expect(JSON.stringify(seen)).not.toMatch(/draft/i);
    expect((await draft(c.headers, request1.id)).body.code).toBe('REPLY_DRAFT_ANSWERED');

    const second = await asked(c, { body: 'Another one?' });
    await reply(c.headers, second.id, 'By hand.').expect(200);
    const { rows } = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where workspace_id = $1 and action like 'support.%' order by id`,
      [c.teacher.workspaceId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'support.draft.ai_on',
      'support.ticket.reply_draft',
      'support.ticket.reply',
    ]);
  });

  it('sends the request and what the team keeps, without people, notes or pictures', async () => {
    const c = await ready();
    const faq = (body: Record<string, unknown>) =>
      http
        .post(`${api}/faqs`)
        .set(c.headers)
        .send({ courseId: c.course.id, itemId: null, publish: true, ...body });
    await faq({ question: 'How much is it?', answer: 'It is 150 EGP.' }).expect(201);
    await faq({ itemId: c.lesson.id, question: 'Units?', answer: 'm/s' }).expect(201);
    await faq({ itemId: c.examId, question: 'Exam one?', answer: 'Hidden from here' }).expect(201);
    await faq({ question: 'Unpublished?', answer: 'Later', publish: false }).expect(201);
    await http
      .post(`${api}/saved-replies`)
      .set(c.headers)
      .send({ title: 'Watch again', body: 'Hi {name}, watch the lesson again.' })
      .expect(201);
    const res = await http
      .post(`${learn(c.teacher.slug)}/help`)
      .set(as(c.student.token))
      .field('kind', 'LESSON')
      .field('lessonId', c.lesson.id)
      .field('body', 'I am Mariam, call 01012345678 or m@example.com. How much is it?')
      .attach(
        'picture',
        await sharp({ create: { width: 60, height: 40, channels: 3, background: '#3366ff' } })
          .png()
          .toBuffer(),
        'p.png',
      )
      .expect(201);
    const { id } = res.body.data as HelpRequestDetail;
    await http
      .post(`${api}/help/${id}/notes`)
      .set(c.headers)
      .send({ body: 'He has not paid yet' })
      .expect(200);

    writer.answer = says('It is 150 EGP, not 200 EGP.');
    const made = (await draft(c.headers, id).expect(200)).body.data as ReplyDraft;
    expect(made).toMatchObject({ body: 'It is 150 EGP, not […].', unseenPicture: true });
    const [brief] = writer.briefs;
    expect(brief).toMatchObject({
      course: { title: 'Physics, term one' },
      about: { kind: 'LESSON', title: 'Speed' },
      picture: true,
      // The lesson's own first.
      questions: [
        { question: 'Units?', answer: 'm/s' },
        { question: 'How much is it?', answer: 'It is 150 EGP.' },
      ],
      saved: [{ title: 'Watch again', body: 'Hi {name}, watch the lesson again.' }],
    });
    expect(brief.talk).toHaveLength(1);
    expect(brief.talk[0].body).toContain('How much is it?');
    expect(JSON.stringify(brief)).not.toMatch(/Mariam|Hany|01012345678|example\.com|paid|Hidden/);
  });

  it('drafts about an exam only once its answers show to the student', async () => {
    const c = await ready();
    const view = await finished(c, c.student);
    const about = await asked(c, { kind: 'EXAM', attemptId: view.id, body: 'What was the third?' });
    expect((await draft(c.headers, about.id)).body.code).toBe('REPLY_DRAFT_EXAM');
    expect(writer.briefs).toHaveLength(0);

    await http
      .post(`${learn(c.teacher.slug)}/attempts/${view.id}/answers-request`)
      .set(c.student.headers)
      .expect(200);
    await draft(c.headers, about.id).expect(200);
    const one = await asked(c, {
      kind: 'QUESTION',
      attemptId: view.id,
      questionId: view.questions[0].id,
      body: 'Why this one?',
    });
    const made = (await draft(c.headers, one.id).expect(200)).body.data as ReplyDraft;
    expect(made.unseenQuestion).toBe(true);
    // Neither the question, nor the mark, nor what was answered.
    expect(JSON.stringify(writer.briefs[1])).not.toContain(view.questions[0].body);

    const never = await ready({ reveal: 'NEVER' });
    const done = await finished(never, never.student);
    const hidden = await asked(never, { kind: 'EXAM', attemptId: done.id });
    expect((await draft(never.headers, hidden.id)).body.code).toBe('REPLY_DRAFT_EXAM');
  });

  it('is for those who may answer, once the owner turns it on', async () => {
    const c = await liveExam();
    const all = { ...c, headers: c.teacher.headers, student: await holder(c) };
    const { id } = await asked(all);
    const helper = await member(c.teacher.workspaceId, [
      'support.ticket.view',
      'support.ticket.reply',
    ]);
    const viewer = await member(c.teacher.workspaceId, ['support.ticket.view']);
    expect(await state(helper)).toEqual({ available: true, enabled: false, left: 100 });
    expect((await draft(helper, id)).body.code).toBe('AI_UNAVAILABLE');
    await turn(helper, true).expect(403);
    await turn(all.headers, true).expect(204);
    await draft(viewer, id).expect(403);
    await draft(helper, id).expect(200);

    // Another teacher's request, a complaint, and one closed.
    const other = await ready();
    await draft(other.headers, id).expect(404);
    await owner.pool.query(
      `update tickets set type = 'COMPLAINT', topic = 'OTHER', course_id = null, about = null where id = $1`,
      [id],
    );
    expect((await draft(helper, id)).body.code).toBe('HELP_NOT_FOUND');
    const closed = await asked(all);
    await http.post(`${api}/help/${closed.id}/close`).set(all.headers).expect(200);
    expect((await draft(helper, closed.id)).body.code).toBe('HELP_CLOSED');
    await turn(all.headers, false).expect(204);
    expect((await state(helper)).enabled).toBe(false);
  });

  it('keeps nothing from a failed request but its cost', async () => {
    const c = await ready();
    const { id } = await asked(c);
    const answers: [() => Promise<ReplyOutcome>, string, number][] = [
      [says(' '), 'wrong_length', 32_000],
      [
        () => Promise.resolve({ state: 'FAILED', reason: 'refusal', usage }),
        'refusal',
        usage.costMicros,
      ],
      [() => Promise.reject(new AiNotSent('429 RateLimitError')), '429 RateLimitError', 0],
      [() => Promise.reject(new Error('socket hang up')), 'Error', 100_000],
    ];
    for (const [answer, error, cost] of answers) {
      writer.answer = answer;
      expect((await draft(c.headers, id).expect(502)).body.code).toBe('REPLY_DRAFT_FAILED');
      const { rows } = await owner.pool.query(
        `select feature, state, error, cost_micros from ai_usage where workspace_id = $1 order by created_at desc limit 1`,
        [c.teacher.workspaceId],
      );
      expect(rows[0]).toEqual({ feature: 'REPLIES', state: 'FAILED', error, cost_micros: cost });
    }
    // The one that cost nothing does not count.
    expect((await state(c.headers)).left).toBe(97);
  });

  it('keeps to the limits: one at a time for a request, the month, the platform', async () => {
    const c = await ready();
    const { id } = await asked(c);
    let go: () => void = () => undefined;
    const now = writer.answer;
    writer.answer = () => new Promise((ok) => (go = () => void now().then(ok)));
    const first = draft(c.headers, id).then((r) => r);
    while (writer.briefs.length === 0) await new Promise((r) => setTimeout(r, 20));
    expect((await draft(c.headers, id)).body.code).toBe('REPLY_DRAFT_RUNNING');
    go();
    expect((await first).status).toBe(200);
    writer.answer = now;

    writer.price = app.get<Env>(ENV, { strict: false }).AI_MONTHLY_LIMIT_USD * 1_000_000;
    expect((await draft(c.headers, id)).body.code).toBe('AI_LIMIT');
    writer.price = 100;
    await owner.pool.query(
      `insert into ai_usage (workspace_id, feature, state, model, cost_micros, finished_at)
       select $1, 'REPLIES', 'DONE', 'fake', 1, now() from generate_series(1, 99)`,
      [c.teacher.workspaceId],
    );
    expect((await draft(c.headers, id)).body.code).toBe('REPLY_DRAFTS_LIMIT');
    expect((await state(c.headers)).left).toBe(0);
    // Its own allowance: another kind of draft is not counted here.
    await owner.pool.query(
      `update ai_usage set feature = 'QUESTIONS' where workspace_id = $1 and cost_micros = 1`,
      [c.teacher.workspaceId],
    );
    expect((await state(c.headers)).left).toBe(99);
  });
});
