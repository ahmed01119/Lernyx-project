import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AttemptView, CourseDetail, ExamDetail, StudentPerformance } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { DatabaseService } from '../../src/database/database.service.js';
import {
  SUMMARY_WRITER,
  type SummaryBrief,
  type SummaryOutcome,
  type SummaryWriter,
} from '../../src/modules/learning/application/summary-writer.port.js';
import { SummaryKeeper } from '../../src/modules/learning/application/summary-keeper.js';
import { SummaryRepository } from '../../src/modules/learning/infrastructure/summary.repository.js';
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

// A student's performance in a course (M10.2, D120): the facts, and the summary AI writes from them
// when the team asks. The AI is a stand-in here; nothing leaves the test.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const usage = { inputTokens: 1000, outputTokens: 100, costMicros: 6000 };
const WORDS = {
  well: ['Finds units well.'],
  hard: ['Loses points on inertia.'],
  changed: null,
  actions: ['Explain inertia again.'],
};

/** The AI as the test wants it: what it was sent, and what it answers. */
class FakeWriter implements SummaryWriter {
  readonly model = 'fake';
  readonly briefs: SummaryBrief[] = [];
  price = 100_000;
  answer: () => Promise<SummaryOutcome> = () =>
    Promise.resolve({ state: 'DONE', words: WORDS, usage });
  ceiling() {
    return this.price;
  }
  write(brief: SummaryBrief) {
    this.briefs.push(brief);
    return this.answer();
  }
}

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'kitab-el-fizya-2026';
const device = (n: number) => ({
  id: `perf-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe("learning: a student's performance", () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  const writer = new FakeWriter();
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
      .overrideProvider(SUMMARY_WRITER)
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
    writer.answer = () => Promise.resolve({ state: 'DONE', words: WORDS, usage });
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.perf@example.com`;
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
    const slug = `perf-teacher-${next()}`;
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

  type Class = Awaited<ReturnType<typeof liveExam>>;
  type Student = Awaited<ReturnType<typeof holder>>;

  const at = (c: Class, s: { userId: string }) =>
    `${api}/students/${s.userId}/courses/${c.course.id}/performance`;
  const read = async (c: Class, s: { userId: string }) =>
    (await http.get(at(c, s)).set(c.teacher.headers).expect(200)).body.data as StudentPerformance;
  const write = (c: Class, s: { userId: string }, headers = c.teacher.headers) =>
    http
      .post(`${at(c, s)}/summary`)
      .set(headers)
      .send({ locale: 'en' });
  const turn = (headers: Record<string, string>, enabled: boolean) =>
    http.put(`${api}/student-summaries`).set(headers).send({ enabled });

  /** An assignment marked so many days ago, out of 10. */
  async function marked(c: Class, students: Student[], title: string, score: number, days: number) {
    const { rows } = await owner.pool.query<{ id: string }>(
      `insert into lessons (workspace_id, course_id, unit_id, title, kind, position, visibility)
       select workspace_id, course_id, unit_id, $2, 'ASSIGNMENT', 100 + (select count(*) from lessons), visibility
       from lessons where id = $1 returning id`,
      [c.lesson.id, title],
    );
    await owner.pool.query(
      `insert into assignments (lesson_id, workspace_id, type, max_score) values ($1, $2, 'UPLOAD', 10)`,
      [rows[0].id, c.teacher.workspaceId],
    );
    for (const s of students) {
      await owner.pool.query(
        `insert into hand_ins (workspace_id, assignment_id, student_user_id, submitted_at, late, score, marked_at)
         values ($1, $2, $3, now() - make_interval(days => $4), false, $5, now())`,
        [c.teacher.workspaceId, rows[0].id, s.userId, days, score],
      );
    }
    return rows[0].id;
  }

  /** The written question of a finished exam marked too, so the attempt counts. */
  async function essay(attemptId: string, earned: number) {
    await owner.pool.query(
      `update attempt_answers set earned = $2 where attempt_id = $1 and earned is null`,
      [attemptId, earned],
    );
    await owner.pool.query(
      `update exam_attempts set pending_essays = 0, score = score + $2 where id = $1`,
      [attemptId, earned],
    );
  }

  /** A student with three marks and the owner's switch on. */
  async function ready() {
    const c = await liveExam();
    const student = await holder(c);
    await marked(c, [student], 'Sheet one', 9, 3);
    await marked(c, [student], 'Sheet two', 9, 2);
    await marked(c, [student], 'Sheet three', 5, 1);
    await turn(c.teacher.headers, true).expect(204);
    return { c, student };
  }

  it('works out the facts without AI', async () => {
    const c = await liveExam();
    const student = await holder(c);
    expect(await read(c, student)).toEqual({
      facts: {
        marks: [],
        average: null,
        trend: null,
        lost: [],
        topics: [],
        missed: [],
        lessons: { out: 0, finished: 0 },
        lastWatchedAt: null,
        live: { held: 0, attended: 0 },
        groups: null,
      },
      summary: null,
      ai: { available: true, enabled: false, left: 50 },
    });

    await marked(c, [student], 'Sheet one', 9, 3);
    await marked(c, [student], 'Sheet two', 9, 2);
    const attempt = await finished(c, student);
    // Not before the written answer is marked.
    expect((await read(c, student)).facts.marks).toHaveLength(2);
    await essay(attempt.id, 1);
    await owner.pool.query(
      `insert into bank_questions (question_id, workspace_id, grade_level_id, subject_id, topic, points)
       select id, workspace_id, $2, $3, 'Inertia', 4 from questions
       where workspace_id = $1 and body = 'Explain inertia.'`,
      [c.teacher.workspaceId, gradeLevelId, subjectId],
    );
    await owner.pool.query(
      `update questions set bank_question_id = id where workspace_id = $1 and body = 'Explain inertia.'`,
      [c.teacher.workspaceId],
    );
    const { facts } = await read(c, student);
    // 2 + 3 + 0 (true or false, wrong here or right) + 1 of 10.
    const exam = facts.marks.at(-1)!;
    expect(exam).toMatchObject({ title: 'Motion quiz', kind: 'EXAM', max: 10, classAverage: null });
    expect(facts.trend).toEqual({ direction: 'DOWN', earlier: 90, latest: exam.percent });
    expect(facts.lost[0]).toMatchObject({ question: 'Explain inertia.', lost: 3, points: 4 });
    expect(facts.topics).toEqual([{ topic: 'Inertia', lost: 3, points: 4 }]);
    expect(facts.lost.reduce((n, q) => n + q.lost, 0)).toBe(10 - exam.score);
  });

  it('counts live classes, missed exams, and the class once enough have a mark', async () => {
    const c = await liveExam();
    const students: Student[] = [];
    for (let i = 0; i < 5; i++) students.push(await holder(c));
    const [student] = students;
    await marked(c, students.slice(0, 4), 'Few', 6, 2);
    await marked(c, students, 'All', 8, 1);
    expect((await read(c, student)).facts.marks.map((m) => m.classAverage)).toEqual([null, 80]);

    for (const [i, title] of ['Live one', 'Live two'].entries()) {
      const { rows } = await owner.pool.query<{ id: string }>(
        `insert into lessons (workspace_id, course_id, unit_id, title, kind, position, visibility)
         select workspace_id, course_id, unit_id, $2, 'LIVE', 200 + $3::int, visibility
         from lessons where id = $1 returning id`,
        [c.lesson.id, title, i],
      );
      await owner.pool.query(
        `insert into live_classes (lesson_id, workspace_id, starts_at, started_at, opened_at, ended_at)
         values ($1, $2, now(), now(), now(), now() + interval '1 second')`,
        [rows[0].id, c.teacher.workspaceId],
      );
      if (i === 0) {
        await owner.pool.query(
          `insert into live_visits (lesson_id, session, workspace_id, user_id, joined_at, last_seen_at)
           values ($1, 's1', $2, $3, now(), now())`,
          [rows[0].id, c.teacher.workspaceId, student.userId],
        );
      }
    }
    await owner.pool.query(`update exams set closes_at = now() where lesson_id = $1`, [c.examId]);
    expect((await read(c, student)).facts.live).toEqual({ held: 2, attended: 1 });
    expect((await read(c, student)).facts.missed).toEqual(['Motion quiz']);
  });

  it('writes a summary for the team only when asked, without who the student is', async () => {
    const { c, student } = await ready();
    await owner.pool.query(
      `update lessons set title = 'Sheet of Mariam' where course_id = $1 and title = 'Sheet two'`,
      [c.course.id],
    );
    expect(writer.briefs).toHaveLength(0);
    const done = (await write(c, student).expect(200)).body.data as StudentPerformance;
    expect(done.summary).toMatchObject({ ...WORDS, outdated: false });
    expect(done.summary!.by).toMatch(/^Hany/);
    expect(done.ai.left).toBe(49);
    expect(writer.briefs).toHaveLength(1);
    const sent = JSON.stringify(writer.briefs[0]);
    expect(sent).not.toMatch(/Mariam|Hany|example\.com/);
    expect(sent).toContain('Sheet of [name]');

    // Nothing new, nothing to pay for.
    expect((await write(c, student)).body.code).toBe('SUMMARY_UP_TO_DATE');
    await marked(c, [student], 'Sheet four', 10, 0);
    expect((await read(c, student)).summary!.outdated).toBe(true);
    await write(c, student).expect(200);
    expect(writer.briefs).toHaveLength(2);

    const { rows } = await owner.pool.query(
      `select state, cost_micros from ai_usage where workspace_id = $1`,
      [c.teacher.workspaceId],
    );
    expect(rows).toEqual([
      { state: 'DONE', cost_micros: 6000 },
      { state: 'DONE', cost_micros: 6000 },
    ]);
    // Gone after 90 days.
    const keeper = new SummaryKeeper(
      app.get(DatabaseService),
      app.get(SummaryRepository, { strict: false }),
    );
    await keeper.run(new Date(Date.now() + 89 * 86_400_000));
    expect((await read(c, student)).summary).not.toBeNull();
    await keeper.run(new Date(Date.now() + 91 * 86_400_000));
    expect((await read(c, student)).summary).toBeNull();
  });

  it('needs the owner, enough marks, and the right to see marks', async () => {
    const { c, student } = await ready();
    const other = await liveExam();
    await http.get(at(c, student)).set(other.teacher.headers).expect(404);
    await http.get(at(c, student)).set(student.headers).expect(400);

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
    await member(['students.view']);
    await http.get(at(c, student)).set(theirs).expect(403);
    await member(['students.view', 'assessment.result.view']);
    await http.get(at(c, student)).set(theirs).expect(200);
    await turn(theirs, false).expect(403);
    // A member who is also a student here does not read about themselves.
    await grant(c.teacher.headers, helper.email, c.course.id);
    await http.get(at(c, helper)).set(theirs).expect(403);

    const fresh = await holder(c);
    expect((await write(c, fresh)).body.code).toBe('SUMMARY_TOO_EARLY');
    await turn(c.teacher.headers, false).expect(204);
    expect((await write(c, student)).body.code).toBe('AI_UNAVAILABLE');
    expect(writer.briefs).toHaveLength(0);
  });

  it('shows nothing made up, and still counts what it cost', async () => {
    const { c, student } = await ready();
    const answers: [() => Promise<SummaryOutcome>, string, number][] = [
      [
        () =>
          Promise.resolve({ state: 'DONE', words: { ...WORDS, changed: 'Down by 4321.' }, usage }),
        'unknown_number',
        6000,
      ],
      [() => Promise.resolve({ state: 'FAILED', reason: 'refusal', usage }), 'refusal', 6000],
      [() => Promise.reject(new Error('socket hang up')), 'Error', 100_000],
    ];
    for (const [answer, error, cost] of answers) {
      writer.answer = answer;
      const res = await write(c, student).expect(502);
      expect(res.body.code).toBe('SUMMARY_FAILED');
      const { rows } = await owner.pool.query(
        `select state, error, cost_micros from ai_usage where workspace_id = $1 order by created_at desc limit 1`,
        [c.teacher.workspaceId],
      );
      expect(rows[0]).toEqual({ state: 'FAILED', error, cost_micros: cost });
    }
    expect((await read(c, student)).summary).toBeNull();
  });

  it('keeps to the limits of the month, and to one at a time', async () => {
    const { c, student } = await ready();
    let go: () => void = () => undefined;
    writer.answer = () =>
      new Promise((ok) => (go = () => ok({ state: 'DONE', words: WORDS, usage })));
    const first = write(c, student).then((r) => r);
    while (writer.briefs.length === 0) await new Promise((r) => setTimeout(r, 20));
    expect((await write(c, student)).body.code).toBe('SUMMARY_RUNNING');
    go();
    expect((await first).status).toBe(200);

    await marked(c, [student], 'Sheet four', 10, 0);
    const limit = app.get<Env>(ENV, { strict: false }).AI_MONTHLY_LIMIT_USD;
    writer.price = limit * 1_000_000;
    expect((await write(c, student)).body.code).toBe('AI_LIMIT');
    writer.price = 100;
    await owner.pool.query(
      `insert into ai_usage (workspace_id, feature, state, model, cost_micros, finished_at)
       select $1, 'SUMMARY', 'DONE', 'fake', 1, now() from generate_series(1, 49)`,
      [c.teacher.workspaceId],
    );
    expect((await write(c, student)).body.code).toBe('SUMMARY_LIMIT');
    expect(writer.briefs).toHaveLength(1);
  });
});
