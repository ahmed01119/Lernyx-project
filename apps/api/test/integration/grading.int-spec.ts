import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  GradingItem,
  GradingPage,
  AttemptResult,
  AttemptView,
  CourseDetail,
  ExamDetail,
  StudentExam,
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

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Marking over HTTP (M3.3a): the pass mark, the queue of written answers, marks and notes reaching
// the student, and who may mark.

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
  id: `grading-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: marking', () => {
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
    const identifier = `user${n}.grading@example.com`;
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
    const slug = `grading-teacher-${next()}`;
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

  /** A student who sat the exam with right choices and a written answer, and submitted. */
  async function submitted(c: Awaited<ReturnType<typeof liveExam>>, essay = 'Inertia keeps it.') {
    const student = await holder(c);
    const path = learn(c.teacher.slug);
    const view = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    const answers = rightAnswers(view);
    answers[3] = { questionId: answers[3].questionId, text: essay };
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers })
      .expect(200);
    const result = (
      await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    return { student, attemptId: view.id, result };
  }

  it('marks a written answer, adds it to the mark, and settles the pass mark', async () => {
    const c = await liveExam({ passPercent: 70 });
    expect(c.exam.passPercent).toBe(70);
    const { student, attemptId, result } = await submitted(c);
    // 6 of 10 so far; 7 are needed and the written answer may still bring them.
    expect(result).toMatchObject({ score: 6, pendingEssays: 1, passPercent: 70, passed: null });

    const queue = (await http.get(`${api}/grading`).set(c.teacher.headers).expect(200)).body
      .data as GradingPage;
    expect(queue.exams).toEqual([
      { id: c.examId, title: 'Motion quiz', courseTitle: 'Physics, term one', pending: 1 },
    ]);
    expect(queue.total).toBe(1);
    const [item] = queue.items;
    expect(item).toMatchObject({
      attemptId,
      examTitle: 'Motion quiz',
      text: 'Inertia keeps it.',
      earned: null,
      question: { body: 'Explain inertia.', points: 4, explanation: 'Resisting change.' },
    });
    expect(item.student.name).toMatch(/^User \d+$/);

    const tooMany = await http
      .put(`${api}/grading/answers/${item.answerId}`)
      .set(c.teacher.headers)
      .send({ earned: 5 })
      .expect(400);
    expect(tooMany.body.errors).toEqual([{ field: 'earned', code: 'TOO_HIGH' }]);

    const marked = (
      await http
        .put(`${api}/grading/answers/${item.answerId}`)
        .set(c.teacher.headers)
        .send({ earned: 3, note: 'Good, give an example next time.' })
        .expect(200)
    ).body.data as GradingItem;
    expect(marked).toMatchObject({ earned: 3, note: 'Good, give an example next time.' });
    expect(marked.gradedBy).toMatch(/^User \d+$/);

    const path = learn(c.teacher.slug);
    // The right answers and the teacher's note show once asked for (D90).
    const after = (
      await http
        .post(`${path}/attempts/${attemptId}/answers-request`)
        .set(student.headers)
        .expect(200)
    ).body.data as AttemptResult;
    expect(after).toMatchObject({ score: 9, pendingEssays: 0, passed: true });
    expect(after.questions[3]).toMatchObject({
      earned: 3,
      note: 'Good, give an example next time.',
    });
    const page = (await http.get(`${path}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(page).toMatchObject({ bestScore: 9, passPercent: 70 });
    expect(page.attempts[0]).toMatchObject({ score: 9, pendingEssays: 0, passed: true });

    // Nothing left to mark; the marked list holds it, and marking again replaces the marks.
    const empty = (await http.get(`${api}/grading`).set(c.teacher.headers).expect(200)).body
      .data as GradingPage;
    expect(empty).toMatchObject({ exams: [], items: [], total: 0 });
    const done = (
      await http
        .get(`${api}/grading?state=marked&examId=${c.examId}`)
        .set(c.teacher.headers)
        .expect(200)
    ).body.data as GradingPage;
    expect(done.items.map((i) => i.answerId)).toEqual([item.answerId]);
    await http
      .put(`${api}/grading/answers/${item.answerId}`)
      .set(c.teacher.headers)
      .send({ earned: 0 })
      .expect(200);
    const failed = (
      await http.get(`${path}/attempts/${attemptId}/result`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(failed).toMatchObject({ score: 6, pendingEssays: 0, passed: false });
    expect(failed.questions[3].note).toBeNull();
  });

  it('queues only written answers of submitted attempts, for the right people', async () => {
    const c = await liveExam({ maxAttempts: 2 });
    // An empty written answer earns 0 at once; an attempt going on waits until submitted.
    const blank = await submitted(c, '   ');
    expect(blank.result).toMatchObject({ pendingEssays: 0 });
    const going = await holder(c);
    const view = (
      await http
        .post(`${learn(c.teacher.slug)}/exams/${c.examId}/attempts`)
        .set(going.headers)
        .expect(200)
    ).body.data as AttemptView;
    await http
      .put(`${learn(c.teacher.slug)}/attempts/${view.id}/answers`)
      .set(going.headers)
      .send({ answers: [rightAnswers(view)[3]] })
      .expect(200);
    const none = (await http.get(`${api}/grading`).set(c.teacher.headers).expect(200)).body
      .data as GradingPage;
    expect(none.total).toBe(0);

    const { result } = await submitted(c);
    expect(result.passed).toBeNull();
    const queue = (await http.get(`${api}/grading`).set(c.teacher.headers).expect(200)).body
      .data as GradingPage;
    expect(queue.total).toBe(1);
    const answerId = queue.items[0].answerId;

    // A student, and another teacher, cannot mark it.
    await http
      .get(`${api}/grading`)
      .set(as(going.token, c.teacher.workspaceId))
      .expect((r) => expect([403, 404]).toContain(r.status));
    const other = await teacherWorkspace();
    await http
      .put(`${api}/grading/answers/${answerId}`)
      .set(other.headers)
      .send({ earned: 1 })
      .expect(404);
    // An auto-marked answer is not the teacher's to mark.
    const choice = await owner.pool.query<{ id: string }>(
      `select a.id from attempt_answers a join questions q on q.id = a.question_id
       where a.attempt_id = $1 and q.kind = 'SINGLE'`,
      [blank.attemptId],
    );
    await http
      .put(`${api}/grading/answers/${choice.rows[0].id}`)
      .set(c.teacher.headers)
      .send({ earned: 1 })
      .expect(404);
  });

  it('keeps the pass mark between 1 and 100', async () => {
    const c = await liveExam();
    const exam = (await http.get(`${api}/exams/${c.examId}`).set(c.teacher.headers).expect(200))
      .body.data as ExamDetail;
    const bad = await http
      .patch(`${api}/exams/${c.examId}`)
      .set(c.teacher.headers)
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
        passPercent: 0,
      })
      .expect(400);
    expect(bad.body.errors).toEqual([{ field: 'passPercent', code: 'INVALID' }]);
  });
});
