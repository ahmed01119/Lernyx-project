import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ExamResults,
  MyResult,
  StudentExamMark,
  AttemptResult,
  AttemptView,
  CourseDetail,
  ExamDetail,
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

// Results over HTTP (M3.3b): per exam for the teacher, per student for the team, and "My results"
// across teachers.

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
  id: `results-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: results', () => {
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
    const identifier = `user${n}.results@example.com`;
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
    const slug = `results-teacher-${next()}`;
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
          reveal: 'AFTER_SUBMIT',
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

  it('sums up an exam: best marks, bands, questions, and who has not sat it', async () => {
    const c = await liveExam({ maxAttempts: 2, passPercent: 50, durationMinutes: 30 });
    const path = learn(c.teacher.slug);
    // First student: 6 and a written answer waiting, then a worse second attempt.
    const first = await submitted(c);
    const again = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(first.student.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${path}/attempts/${again.id}/away`).set(first.student.headers).expect(204);
    await http.post(`${path}/attempts/${again.id}/submit`).set(first.student.headers).expect(200);
    // Second student: hands in a blank exam.
    const blank = await holder(c);
    const view = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(blank.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${path}/attempts/${view.id}/submit`).set(blank.headers).expect(200);
    // Third student holds the course and has not sat it.
    const absent = await holder(c);

    const get = async () =>
      (await http.get(`${api}/results/exams/${c.examId}`).set(c.teacher.headers).expect(200)).body
        .data as ExamResults;
    let r = await get();
    expect(r).toMatchObject({
      title: 'Motion quiz',
      totalPoints: 10,
      passPercent: 50,
      sat: 2,
      attempts: 3,
      average: 3,
      highest: 6,
      lowest: 0,
      passedCount: 1,
      pendingEssays: 1,
      bands: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    });
    expect(r.students.map((s) => [s.best, s.attempts, s.passed, s.awayCount])).toEqual([
      [6, 2, true, 1],
      [0, 1, false, 0],
    ]);
    expect(r.students[0].bestAttemptId).toBe(first.attemptId);
    expect(r.notSat.map((s) => s.id)).toEqual([absent.userId]);
    // The first question: right once in three attempts.
    expect(r.questions.map((q) => [q.kind, q.percent, q.counted])).toEqual([
      ['SINGLE', 33, 3],
      ['MULTIPLE', 33, 3],
      ['TRUE_FALSE', 33, 3],
      ['ESSAY', 0, 2],
    ]);

    // An attempt left open past its time counts once results are read.
    const late = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(absent.headers).expect(200)
    ).body.data as AttemptView;
    await owner.pool.query(
      `update exam_attempts set deadline_at = now() - interval '5 minutes' where id = $1`,
      [late.id],
    );
    r = await get();
    expect(r).toMatchObject({ sat: 3, attempts: 4, notSat: [] });

    // A student, or another teacher, cannot read them.
    await http
      .get(`${api}/results/exams/${c.examId}`)
      .set(as(absent.token, c.teacher.workspaceId))
      .expect((res) => expect([403, 404]).toContain(res.status));
    const other = await teacherWorkspace();
    await http.get(`${api}/results/exams/${c.examId}`).set(other.headers).expect(404);
  });

  it("shows a student's marks to the team, and each student their own across teachers", async () => {
    const a = await liveExam({ passPercent: 50 });
    const { student } = await submitted(a);
    const b = await liveExam();
    await grant(b.teacher.headers, student.email, b.course.id);
    const path = learn(b.teacher.slug);
    const view = (
      await http.post(`${path}/exams/${b.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200);

    const marks = (
      await http.get(`${api}/results/students/${student.userId}`).set(a.teacher.headers).expect(200)
    ).body.data as StudentExamMark[];
    expect(marks).toEqual([
      expect.objectContaining({
        examId: a.examId,
        title: 'Motion quiz',
        best: 6,
        maxScore: 10,
        attempts: 1,
        pendingEssays: 1,
        passed: true,
      }),
    ]);

    const mine = (await http.get('/api/v1/learn/results').set(student.headers).expect(200)).body
      .data as MyResult[];
    expect(mine.map((m) => [m.teacher.slug, m.examId, m.best])).toEqual([
      [b.teacher.slug, b.examId, 0],
      [a.teacher.slug, a.examId, 6],
    ]);
    const nobody = await signUp('STUDENT');
    const none = (await http.get('/api/v1/learn/results').set(as(nobody.token)).expect(200)).body
      .data as MyResult[];
    expect(none).toEqual([]);
  });
});
