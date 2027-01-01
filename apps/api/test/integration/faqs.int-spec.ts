import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttemptView,
  CourseDetail,
  ExamDetail,
  Faq,
  FaqAi,
  FaqPage,
  HelpRequestDetail,
  NotificationPage,
  StudentFaq,
} from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AccountDirectory } from '../../src/modules/identity/application/account-directory.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import {
  type FaqBrief,
  type FaqDrafter,
  type FaqOutcome,
} from '../../src/modules/support/application/faq-drafter.port.js';
import { FaqWatch } from '../../src/modules/support/application/faq-watch.js';
import { FaqRepository } from '../../src/modules/support/infrastructure/faq.repository.js';
import { WorkspaceTeam } from '../../src/modules/workspaces/application/workspace-team.js';
import { AiNotSent } from '../../src/modules/ai/application/ai-cost.js';
import { AiLedger } from '../../src/modules/ai/application/ai-ledger.js';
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

// Common questions (M10.1, D119): written by the team, seen by students where they stand, and
// drafted by AI from answered help requests. The AI is a stand-in here; nothing leaves the test.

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
  id: `faq-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('support: common questions', () => {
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
    const identifier = `user${n}.faq@example.com`;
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
    const slug = `faq-teacher-${next()}`;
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

  const DAY = 86_400_000;

  /** The AI as the test wants it: what it was sent, and what it answers. */
  class FakeDrafter implements FaqDrafter {
    readonly model = 'fake';
    readonly briefs: FaqBrief[] = [];
    price = 100_000;
    outcome: FaqOutcome = { state: 'WAITING' };
    sending: (() => Promise<string>) | null = null;
    ceiling() {
      return this.price;
    }
    send(brief: FaqBrief) {
      this.briefs.push(brief);
      return this.sending ? this.sending() : Promise.resolve(`run-${this.briefs.length}`);
    }
    collect() {
      return Promise.resolve(this.outcome);
    }
  }

  const usage = { inputTokens: 1000, outputTokens: 100, costMicros: 3000 };

  function watchWith(drafter: FaqDrafter | null, limit = 20) {
    const get = <T>(type: new (...args: never[]) => T) => app.get(type, { strict: false });
    const env = { ...app.get<Env>(ENV, { strict: false }), AI_MONTHLY_LIMIT_USD: limit };
    return new FaqWatch(
      get(DatabaseService),
      get(FaqRepository),
      get(AccountDirectory),
      get(WorkspaceTeam),
      get(Notifier),
      new AiLedger(get(DatabaseService), env),
      drafter,
    );
  }

  const faqsUrl = `${api}/faqs`;
  const create = (headers: Record<string, string>, body: Record<string, unknown>) =>
    http
      .post(faqsUrl)
      .set(headers)
      .send({
        itemId: null,
        question: 'When is F = ma used?',
        answer: 'Always.',
        publish: true,
        ...body,
      });
  const list = async (headers: Record<string, string>, query = '') =>
    (await http.get(`${faqsUrl}${query}`).set(headers).expect(200)).body as FaqPage;
  const seen = async (slug: string, token: string, query: string) =>
    http.get(`${learn(slug)}/faqs?${query}`).set(as(token));
  const questionsOf = (res: { body: { data: StudentFaq[] } }) =>
    res.body.data.map((f) => f.question);
  const setAi = (headers: Record<string, string>, enabled: boolean) =>
    http.put(`${faqsUrl}/ai`).set(headers).send({ enabled });

  /** Answered requests about the lesson, put in directly: asking has its own limits and tests. */
  async function answered(
    c: Awaited<ReturnType<typeof liveExam>>,
    student: { token: string },
    count: number,
    body = 'Why is speed not velocity?',
  ) {
    const res = await ask(c.teacher.slug, student.token, {
      kind: 'LESSON',
      lessonId: c.lesson.id,
      body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const first = (res.body as { data: HelpRequestDetail }).data;
    await http
      .post(`${api}/help/${first.id}/replies`)
      .set(c.teacher.headers)
      .field('body', 'Velocity has a direction.')
      .expect(200);
    const cols = async (table: string) =>
      (
        await owner.pool.query<{ c: string }>(
          `select quote_ident(column_name) c from information_schema.columns
           where table_name = $1 and is_generated = 'NEVER' and column_name not in ('id', 'ticket_id')`,
          [table],
        )
      ).rows
        .map((r) => r.c)
        .join(', ');
    const [ticketCols, messageCols] = [await cols('tickets'), await cols('ticket_messages')];
    const ids = [first.id];
    for (let i = 1; i < count; i++) {
      const { rows } = await owner.pool.query<{ id: string }>(
        `insert into tickets (${ticketCols}) select ${ticketCols} from tickets where id = $1 returning id`,
        [first.id],
      );
      await owner.pool.query(
        `insert into ticket_messages (ticket_id, ${messageCols})
         select $2, ${messageCols} from ticket_messages where ticket_id = $1 order by created_at`,
        [first.id, rows[0].id],
      );
      ids.push(rows[0].id);
    }
    return ids;
  }

  const done = (groups: Extract<FaqOutcome, { state: 'DONE' }>['groups']): FaqOutcome => ({
    state: 'DONE',
    groups,
    usage,
  });
  const alike = (requests: number[]) => ({
    requests,
    question: 'How do speed and velocity differ?',
    answer: 'Velocity has a direction.',
    gap: null,
  });

  /** Other tests' workspaces must not be due in the runs of this one. */
  const allOff = () => owner.pool.query(`update ai_settings set faq_drafts = false`);

  it('is written, published, changed and taken away by the team', async () => {
    const c = await liveExam();
    const { headers } = c.teacher;
    const student = await holder(c);
    const read = async () =>
      questionsOf(await seen(c.teacher.slug, student.token, `courseId=${c.course.id}`));

    expect((await http.get(`${faqsUrl}/courses`).set(headers).expect(200)).body.data).toEqual([
      { id: c.course.id, title: 'Physics, term one' },
    ]);
    const places = await http.get(`${faqsUrl}/places/${c.course.id}`).set(headers).expect(200);
    expect(places.body.data.map((p: { kind: string }) => p.kind)).toEqual(['LESSON', 'EXAM']);

    // A draft may wait for its answer; publishing may not.
    await create(headers, { courseId: c.course.id, answer: '' }).expect(400);
    const draft = (
      await create(headers, { courseId: c.course.id, answer: '', publish: false }).expect(201)
    ).body.data as Faq;
    expect(draft).toMatchObject({ status: 'DRAFT', byAi: false, item: null, version: 1 });
    expect(await read()).toEqual([]);

    const change = (version: number, more: object) =>
      http
        .patch(`${faqsUrl}/${draft.id}`)
        .set(headers)
        .send({
          version,
          itemId: c.lesson.id,
          question: 'When is F = ma used?',
          answer: 'When mass is constant.',
          publish: true,
          ...more,
        });
    const published = (await change(1, {}).expect(200)).body.data as Faq;
    expect(published).toMatchObject({ status: 'PUBLISHED', item: { id: c.lesson.id } });
    const stale = await change(1, {}).expect(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    expect(await read()).toEqual(['When is F = ma used?']);
    expect((await list(headers)).counts).toEqual({ DRAFT: 0, PUBLISHED: 1 });

    await change(2, { publish: false }).expect(200);
    expect(await read()).toEqual([]);
    await http.delete(`${faqsUrl}/${draft.id}`).set(headers).expect(204);
    await http.delete(`${faqsUrl}/${draft.id}`).set(headers).expect(404);
    const { rows } = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where entity_id = $1 order by occurred_at`,
      [draft.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'support.faq.save',
      'support.faq.publish',
      'support.faq.unpublish',
      'support.faq.delete',
    ]);
  });

  it('is kept to its own workspace and to those who may manage it', async () => {
    const c = await liveExam();
    const other = await liveExam();
    const faq = (await create(c.teacher.headers, { courseId: c.course.id }).expect(201)).body
      .data as Faq;
    // Another teacher neither sees it nor puts questions on this course.
    expect((await list(other.teacher.headers)).data).toEqual([]);
    await http.delete(`${faqsUrl}/${faq.id}`).set(other.teacher.headers).expect(404);
    await create(other.teacher.headers, { courseId: c.course.id }).expect(404);
    await create(other.teacher.headers, { courseId: other.course.id, itemId: c.lesson.id }).expect(
      404,
    );
    // Nor does a student manage it.
    const student = await holder(c);
    await http.get(faqsUrl).set(as(student.token, c.teacher.workspaceId)).expect(404);
    // A member needs the right to manage help requests, and only the owner decides about AI.
    const helper = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id) values ($1, $2)`,
      [c.teacher.workspaceId, helper.userId],
    );
    const member = async (permissions: string[]) => {
      await owner.pool.query(
        `update workspace_members set extra_permissions = $3 where workspace_id = $1 and user_id = $2`,
        [c.teacher.workspaceId, helper.userId, permissions],
      );
      await app.get(RedisService).client.flushall();
    };
    const theirs = as(helper.token, c.teacher.workspaceId);
    await member(['support.ticket.view']);
    await http.get(faqsUrl).set(theirs).expect(403);
    await member(['support.ticket.view', 'support.ticket.assign']);
    expect((await list(theirs)).data).toHaveLength(1);
    expect((await setAi(theirs, true)).status).toBe(403);
    // Nor is it read through another teacher's address.
    expect((await seen(other.teacher.slug, student.token, `courseId=${c.course.id}`)).status).toBe(
      404,
    );
  });

  it('shows students only what belongs where they stand', async () => {
    const c = await liveExam();
    const { headers, slug, token } = c.teacher;
    const put = (question: string, itemId: string | null) =>
      create(headers, { courseId: c.course.id, question, itemId }).expect(201);
    await put('On the exam', c.examId);
    await put('On the lesson', c.lesson.id);
    await put('On the course', null);
    const student = await holder(c);
    const stranger = await signUp('STUDENT');
    const at = (who: { token: string }, query: string) => seen(slug, who.token, query);

    // The exam's question is nowhere before the result.
    expect(questionsOf(await at(student, `courseId=${c.course.id}`))).toEqual([
      'On the course',
      'On the lesson',
    ]);
    expect(questionsOf(await at(student, `lessonId=${c.lesson.id}`))).toEqual([
      'On the course',
      'On the lesson',
    ]);
    expect((await at(student, `lessonId=${c.examId}`)).status).toBe(404);
    expect((await at(student, '')).status).toBe(400);
    expect((await at({ token }, `courseId=${c.course.id}`)).status).toBe(200);

    // Without the course: nothing, unless the lesson is free.
    expect((await at(stranger, `courseId=${c.course.id}`)).status).toBe(404);
    expect((await at(stranger, `lessonId=${c.lesson.id}`)).status).toBe(404);
    await owner.pool.query(`update lessons set is_free_preview = true where id = $1`, [
      c.lesson.id,
    ]);
    expect((await at(stranger, `lessonId=${c.lesson.id}`)).status).toBe(200);

    // With a result: once right answers show.
    const attempt = await finished(c, student);
    expect((await at(stranger, `attemptId=${attempt.id}`)).status).toBe(404);
    expect(questionsOf(await at(student, `attemptId=${attempt.id}`))).toEqual(['On the course']);
    await http
      .post(`${learn(slug)}/attempts/${attempt.id}/answers-request`)
      .set(student.headers)
      .send({})
      .expect(200);
    expect(questionsOf(await at(student, `attemptId=${attempt.id}`))).toEqual([
      'On the course',
      'On the exam',
    ]);
  });

  it('drafts with AI only once the owner turns it on, without who people are', async () => {
    await allOff();
    const c = await liveExam();
    const { headers } = c.teacher;
    const student = await holder(c);
    const ids = await answered(
      c,
      student,
      20,
      'Mr. Hany, I am Mariam (01012345678). Why is speed not velocity?',
    );
    const ai = new FakeDrafter();
    const watch = watchWith(ai);

    await watch.run();
    expect(ai.briefs).toHaveLength(0);
    const on = (await setAi(headers, true).expect(200)).body.data as FaqAi;
    expect(on).toEqual({ available: true, enabled: true, waiting: 20, last: null });
    await watch.run();
    expect(ai.briefs).toHaveLength(1);
    expect(ai.briefs[0].requests).toHaveLength(20);
    expect(ai.briefs[0].requests[0]).toEqual({
      course: 'Physics, term one',
      about: 'Speed',
      talk: [
        {
          fromTeam: false,
          body: 'Mr. [name], I am [name] ([contact]). Why is speed not velocity?',
        },
        { fromTeam: true, body: 'Velocity has a direction.' },
      ],
    });

    // Not sent twice while it waits.
    await watch.run();
    expect(ai.briefs).toHaveLength(1);
    expect((await http.get(`${faqsUrl}/ai`).set(headers)).body.data.last.state).toBe('RUNNING');

    ai.outcome = done([alike([1, 2, 3, 4]), alike([5, 6])]);
    await watch.run();
    const drafts = await list(headers, '?status=DRAFT');
    expect(drafts.data).toHaveLength(1);
    const [draft] = drafts.data;
    expect(draft).toMatchObject({ byAi: true, requests: 4, gap: null, item: { id: c.lesson.id } });
    const behind = await http.get(`${faqsUrl}/${draft.id}/requests`).set(headers).expect(200);
    expect(behind.body.data).toHaveLength(4);
    for (const r of behind.body.data as { id: string }[]) expect(ids).toContain(r.id);
    const note = (await bell(c.teacher.token)).data.find((n) => n.kind === 'FAQ_DRAFTS')!;
    expect(note).toMatchObject({
      count: 1,
      link: `/w/${c.teacher.slug}/help/faqs?status=DRAFT`,
    });
    const { rows } = await owner.pool.query(
      `select state, cost_micros, results from ai_usage where workspace_id = $1`,
      [c.teacher.workspaceId],
    );
    expect(rows).toEqual([{ state: 'DONE', cost_micros: 3000, results: 1 }]);

    // Nothing reached students. Refused, it stays away and AI is told of it.
    const read = async () =>
      questionsOf(await seen(c.teacher.slug, student.token, `courseId=${c.course.id}`));
    expect(await read()).toEqual([]);
    await http.delete(`${faqsUrl}/${draft.id}`).set(headers).expect(204);
    expect((await list(headers, '?status=DRAFT')).data).toEqual([]);

    // A week later, with 20 more: those behind the draft are not sent again, the others are once.
    await owner.pool.query(
      `update tickets set status = 'CLOSED', closed_at = now() where workspace_id = $1`,
      [c.teacher.workspaceId],
    );
    await answered(c, student, 20, 'What is a vector?');
    await watch.run(new Date(Date.now() + 6 * DAY));
    expect(ai.briefs).toHaveLength(1);
    await watch.run(new Date(Date.now() + 7 * DAY));
    expect(ai.briefs).toHaveLength(2);
    expect(ai.briefs[1].requests).toHaveLength(36);
    expect(ai.briefs[1].known).toEqual([
      { course: 'Physics, term one', question: 'How do speed and velocity differ?' },
    ]);
  });

  it('waits for twenty answered requests, and drops what came back after it was turned off', async () => {
    await allOff();
    const c = await liveExam();
    const { headers } = c.teacher;
    const student = await holder(c);
    await answered(c, student, 19);
    await setAi(headers, true).expect(200);
    const ai = new FakeDrafter();
    await watchWith(ai).run();
    expect(ai.briefs).toHaveLength(0);

    await owner.pool.query(
      `update tickets set status = 'CLOSED', closed_at = now() where workspace_id = $1`,
      [c.teacher.workspaceId],
    );
    await answered(c, student, 1);
    await watchWith(ai).run();
    expect(ai.briefs).toHaveLength(1);
    await setAi(headers, false).expect(200);
    ai.outcome = done([alike([1, 2, 3])]);
    await watchWith(ai).run();
    expect((await list(headers, '?status=DRAFT')).data).toEqual([]);
  });

  it('spends no more than the month allows', async () => {
    await allOff();
    const c = await liveExam();
    const student = await holder(c);
    await answered(c, student, 20);
    await setAi(c.teacher.headers, true).expect(200);
    // The student's assistant has a budget of its own, and its tests may have run before these.
    const { rows } = await owner.pool.query<{ sum: string | null }>(
      `select sum(cost_micros) from ai_usage
       where feature <> 'ASSISTANT' and created_at > now() - interval '40 days'`,
    );
    const spent = Number(rows[0].sum ?? 0) / 1_000_000;
    const ai = new FakeDrafter();
    ai.price = 1_000_000;
    await watchWith(ai, spent + 0.99).run();
    expect(ai.briefs).toHaveLength(0);
    await watchWith(ai, spent + 1.01).run();
    expect(ai.briefs).toHaveLength(1);
  });

  it('tries a refused run again the next day, and gives up one that was cut off', async () => {
    await allOff();
    const c = await liveExam();
    const student = await holder(c);
    await answered(c, student, 20);
    await setAi(c.teacher.headers, true).expect(200);
    const ai = new FakeDrafter();
    ai.sending = () => Promise.reject(new AiNotSent('401 AuthenticationError'));
    const watch = watchWith(ai);
    const runs = async () =>
      (
        await owner.pool.query<{ state: string; cost_micros: number; error: string | null }>(
          `select state, cost_micros, error from ai_usage where workspace_id = $1 order by created_at`,
          [c.teacher.workspaceId],
        )
      ).rows;
    await watch.run();
    expect(await runs()).toEqual([
      { state: 'FAILED', cost_micros: 0, error: '401 AuthenticationError' },
    ]);
    await watch.run();
    expect(ai.briefs).toHaveLength(1);

    // The line broke while sending: it may have gone out, so its cost stays counted.
    ai.sending = () => Promise.reject(new Error('socket hang up'));
    await watch.run(new Date(Date.now() + 1.1 * DAY));
    expect((await runs())[1]).toEqual({ state: 'SENDING', cost_micros: 100_000, error: null });
    await watch.run(new Date(Date.now() + 1.2 * DAY));
    expect((await runs())[1]).toEqual({ state: 'FAILED', cost_micros: 100_000, error: 'cut_off' });
  });
});
