import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttemptResult,
  AttemptView,
  CourseDetail,
  ExamDetail,
  LearnLesson,
  PublicCourse,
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

// Taking exams over HTTP (M3.2): access, the time kept on the server, saving, marking, the reveal
// rule, the attempt limit and starts at the same moment.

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
  id: `attempts-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: taking exams', () => {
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
    const identifier = `user${n}.attempts@example.com`;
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
    const slug = `attempts-teacher-${next()}`;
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

  /** A small PDF uploaded to a lesson, so it has something to finish. */
  async function addPdf(headers: Record<string, string>, lessonId: string) {
    const bytes = Buffer.alloc(2000, 0x20);
    bytes.write('%PDF-1.7\n', 0);
    const ticket = await http
      .post(`${api}/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind: 'DOCUMENT', fileName: 'notes.pdf', sizeBytes: bytes.length })
      .expect(201);
    const { uploadUrl, media } = ticket.body.data as { uploadUrl: string; media: { id: string } };
    await http
      .put(uploadUrl)
      .set('Upload-Offset', '0')
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
    await http.post(`${api}/media/${media.id}/complete`).set(headers).expect(200);
  }

  it('keeps a fixed order: each item opens once the one before is finished (M3.4)', async () => {
    const c = await liveExam({ maxAttempts: 2, passPercent: 50 });
    const { headers } = c.teacher;
    const base = `${api}/courses/${c.course.id}`;
    await addPdf(headers, c.lesson.id);
    const after = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId: c.lesson.unitId, title: 'Force' })
        .expect(201)
    ).body.data as CourseDetail;
    const force = after.units[0].lessons[2];
    await addPdf(headers, force.id);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    const turned = await http
      .patch(base)
      .set(headers)
      .send({ version, fixedOrder: true })
      .expect(200);
    expect((turned.body.data as CourseDetail).fixedOrder).toBe(true);

    const student = await holder(c);
    const L = learn(c.teacher.slug);
    const lessonPage = (id: string, as: Record<string, string> = student.headers) =>
      http.get(`${L}/lessons/${id}`).set(as);

    // Only the first lesson is open; the exam and the next lesson wait for it.
    const first = (await lessonPage(c.lesson.id).expect(200)).body.data as LearnLesson;
    expect(first.fixedOrder).toBe(true);
    const items = first.outline[0].lessons;
    expect(items.map((l) => l.orderLocked)).toEqual([false, true, true]);
    let exam = (await http.get(`${L}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(exam.waitsFor?.id).toBe(c.lesson.id);
    expect(exam.canStart).toBe(false);
    const refused = await http
      .post(`${L}/exams/${c.examId}/attempts`)
      .set(student.headers)
      .expect(403);
    expect(refused.body.code).toBe('ORDER_LOCKED');
    expect(refused.body.before.id).toBe(c.lesson.id);
    expect((await lessonPage(force.id).expect(403)).body.before.id).toBe(c.lesson.id);
    // The team is never held back.
    await lessonPage(force.id, as(c.teacher.token)).expect(200);

    // Finishing the lesson opens the exam; failing it keeps the next lesson closed.
    await http.post(`${L}/lessons/${c.lesson.id}/complete`).set(student.headers).expect(200);
    exam = (await http.get(`${L}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(exam.waitsFor).toBeNull();
    const failed = (
      await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${L}/attempts/${failed.id}/submit`).set(student.headers).expect(200);
    expect((await lessonPage(force.id).expect(403)).body.before.id).toBe(c.examId);

    // 6 of 10 with the written answer waiting reaches the mark of 5: the next lesson opens.
    const second = (
      await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http
      .put(`${L}/attempts/${second.id}/answers`)
      .set(student.headers)
      .send({ answers: rightAnswers(second) })
      .expect(200);
    await http.post(`${L}/attempts/${second.id}/submit`).set(student.headers).expect(200);
    const opened = (await lessonPage(force.id).expect(200)).body.data as LearnLesson;
    expect(opened.outline[0].lessons.map((l) => [l.completed, l.orderLocked])).toEqual([
      [true, false],
      [true, false],
      [false, false],
    ]);
  });

  /** A minimal MP4 of `seconds`, uploaded to a lesson; returns the video's id. */
  async function addVideo(headers: Record<string, string>, lessonId: string, seconds: number) {
    const box = (type: string, body: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(8 + body.length, 0);
      head.write(type, 4, 'latin1');
      return Buffer.concat([head, body]);
    };
    const mvhd = Buffer.alloc(20);
    mvhd.writeUInt32BE(600, 12);
    mvhd.writeUInt32BE(600 * seconds, 16);
    const bytes = Buffer.concat([
      box('ftyp', Buffer.from('isom0000')),
      box('mdat', Buffer.alloc(4096)),
      box('moov', box('mvhd', mvhd)),
    ]);
    const ticket = await http
      .post(`${api}/lessons/${lessonId}/media`)
      .set(headers)
      .send({ kind: 'VIDEO', fileName: `part-${seconds}.mp4`, sizeBytes: bytes.length })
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

  it('shows an exam after a video, and with a fixed order the next video waits for it (M3.4b)', async () => {
    const c = await liveExam({ maxAttempts: 2 });
    const { headers } = c.teacher;
    const first = await addVideo(headers, c.lesson.id, 4);
    const second = await addVideo(headers, c.lesson.id, 6);
    let exam = (await http.get(`${api}/exams/${c.examId}`).set(headers).expect(200)).body
      .data as ExamDetail;
    expect(exam.videoChoices?.videos.map((v) => v.id)).toEqual([first, second]);
    const settings = {
      version: exam.version,
      title: 'Motion quiz',
      instructions: '',
      durationMinutes: null,
      opensAt: null,
      closesAt: null,
      maxAttempts: 2,
      shuffleQuestions: false,
      shuffleOptions: false,
      reveal: 'ON_REQUEST',
    };
    // Only a video of the lesson before the exam.
    const wrong = await http
      .patch(`${api}/exams/${c.examId}`)
      .set(headers)
      .send({ ...settings, afterMediaId: c.examId })
      .expect(400);
    expect(wrong.body.errors).toEqual([{ field: 'afterMediaId', code: 'INVALID' }]);
    exam = (
      await http
        .patch(`${api}/exams/${c.examId}`)
        .set(headers)
        .send({ ...settings, afterMediaId: first })
        .expect(200)
    ).body.data as ExamDetail;
    expect(exam.afterMediaId).toBe(first);
    const base = `${api}/courses/${c.course.id}`;
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.patch(base).set(headers).send({ version, fixedOrder: true }).expect(200);

    const student = await holder(c);
    const L = learn(c.teacher.slug);
    const page = async () =>
      (await http.get(`${L}/lessons/${c.lesson.id}`).set(student.headers).expect(200)).body
        .data as LearnLesson;
    let lesson = await page();
    expect(lesson.videos[0].examsAfter.map((e) => e.id)).toEqual([c.examId]);
    expect(lesson.videos[0].orderLocked).toBe(false);
    expect(lesson.videos[1].orderLocked).toBe(true);
    // First the earlier part of the same lesson, then the exam after it.
    expect(lesson.videos[1].waitsFor?.id).toBe(c.lesson.id);
    // The exam waits for its video, not for the whole lesson.
    expect(lesson.outline[0].lessons[1].orderLocked).toBe(true);
    const locked = await http.post(`${L}/media/${second}/play`).set(student.headers).expect(403);
    expect(locked.body.before.id).toBe(c.lesson.id);

    // Watching the first video opens the exam; submitting it opens the second video.
    const ticket = (await http.post(`${L}/media/${first}/play`).set(student.headers).expect(200))
      .body.data as { sessionId: string };
    await http
      .post(`${L}/sessions/${ticket.sessionId}/heartbeat`)
      .set(student.headers)
      .send({ ranges: [[0, 4]], positionSeconds: 4 })
      .expect(200);
    lesson = await page();
    expect(lesson.outline[0].lessons[1].orderLocked).toBe(false);
    expect(lesson.videos[1].waitsFor?.id).toBe(c.examId);
    const attempt = (
      await http.post(`${L}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    await http.post(`${L}/attempts/${attempt.id}/submit`).set(student.headers).expect(200);
    lesson = await page();
    expect(lesson.videos[1].orderLocked).toBe(false);
    expect(lesson.videos[0].examsAfter[0].completed).toBe(true);
    await http.post(`${L}/media/${second}/play`).set(student.headers).expect(200);
  });

  it('opens to holders of the course, never to the team, and lists the exam in the outline', async () => {
    const c = await liveExam();
    const outsider = await signUp('STUDENT');
    const page = (
      await http
        .get(`${learn(c.teacher.slug)}/exams/${c.examId}`)
        .set(as(outsider.token))
        .expect(200)
    ).body.data as StudentExam;
    expect(page).toMatchObject({
      title: 'Motion quiz',
      unitTitle: 'Motion',
      questionCount: 4,
      totalPoints: 10,
      state: 'OPEN',
      locked: true,
      preview: false,
      canStart: false,
      attempts: [],
      bestScore: null,
    });
    const locked = await http
      .post(`${learn(c.teacher.slug)}/exams/${c.examId}/attempts`)
      .set(as(outsider.token))
      .expect(403);
    expect(locked.body.code).toBe('EXAM_LOCKED');

    // The team sees the page but cannot sit the exam.
    const team = (
      await http
        .get(`${learn(c.teacher.slug)}/exams/${c.examId}`)
        .set(as(c.teacher.token))
        .expect(200)
    ).body.data as StudentExam;
    expect(team).toMatchObject({ preview: true, canStart: false });
    const staff = await http
      .post(`${learn(c.teacher.slug)}/exams/${c.examId}/attempts`)
      .set(as(c.teacher.token))
      .expect(403);
    expect(staff.body.code).toBe('EXAM_STAFF_PREVIEW');

    // A holder sees the exam beside the lesson, and may start.
    const student = await holder(c);
    const lesson = (
      await http
        .get(`${learn(c.teacher.slug)}/lessons/${c.lesson.id}`)
        .set(student.headers)
        .expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons.map((l) => [l.kind, l.title, l.canWatch])).toEqual([
      ['LESSON', 'Speed', true],
      ['EXAM', 'Motion quiz', true],
    ]);
    expect(lesson.nextId).toBeNull();
    const open = (
      await http
        .get(`${learn(c.teacher.slug)}/exams/${c.examId}`)
        .set(student.headers)
        .expect(200)
    ).body.data as StudentExam;
    expect(open).toMatchObject({ locked: false, canStart: true });

    // The public course page lists it too; its card counts lessons only.
    const pub = (
      await http.get(`/api/v1/public/teachers/${c.teacher.slug}/courses/${c.course.id}`).expect(200)
    ).body.data as PublicCourse;
    expect(pub.units[0].lessons.map((l) => [l.kind, l.title])).toEqual([
      ['LESSON', 'Speed'],
      ['EXAM', 'Motion quiz'],
    ]);
  });

  it('hides an exam without questions, and one of another teacher', async () => {
    const empty = await liveExam({}, false);
    const student = await holder(empty);
    await http
      .get(`${learn(empty.teacher.slug)}/exams/${empty.examId}`)
      .set(student.headers)
      .expect(404);
    const pub = (
      await http
        .get(`/api/v1/public/teachers/${empty.teacher.slug}/courses/${empty.course.id}`)
        .expect(200)
    ).body.data as PublicCourse;
    expect(pub.units[0].lessons.map((l) => l.kind)).toEqual(['LESSON']);

    const other = await liveExam();
    await http
      .get(`${learn(empty.teacher.slug)}/exams/${other.examId}`)
      .set(student.headers)
      .expect(404);
  });

  it('saves answers, marks on submit, shows the review, and keeps to the attempt limit', async () => {
    const c = await liveExam();
    const student = await holder(c);
    const path = learn(c.teacher.slug);
    const view = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    expect(view).toMatchObject({ number: 1, deadlineAt: null, submitted: false, answers: [] });
    expect(view.questions).toHaveLength(4);
    // Right answers never reach the device while the attempt is going on.
    const raw = JSON.stringify(view);
    expect(raw).not.toMatch(/isCorrect|explanation|"answer":false/);

    // Starting again resumes the same attempt.
    const again = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    expect(again.id).toBe(view.id);

    const answers = rightAnswers(view);
    // A choice of another question, or two choices on a single-answer question, are refused.
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: [{ questionId: answers[0].questionId, optionIds: answers[1].optionIds }] })
      .expect(400);
    // A wrong choice first, then the right one replaces it.
    const wrong = view.questions[0].options.find((o) => o.body === 'kg')!.id;
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: [{ questionId: answers[0].questionId, optionIds: [wrong] }] })
      .expect(200);
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers })
      .expect(200);
    await http.post(`${path}/attempts/${view.id}/away`).set(student.headers).expect(204);

    // Another student cannot read or answer this attempt.
    const other = await holder(c);
    await http.get(`${path}/attempts/${view.id}`).set(other.headers).expect(404);
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(other.headers)
      .send({ answers })
      .expect(404);

    const resumed = (await http.get(`${path}/attempts/${view.id}`).set(student.headers).expect(200))
      .body.data as AttemptView;
    expect(resumed.answers).toHaveLength(4);

    const submitted = (
      await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    // The mark at once; the right answers when the student asks (D90).
    expect(submitted).toMatchObject({
      score: 6,
      maxScore: 10,
      pendingEssays: 1,
      byTimer: false,
      revealed: false,
      canRequest: true,
      attemptsLeft: 0,
      questions: [],
    });
    const result = (
      await http
        .post(`${path}/attempts/${view.id}/answers-request`)
        .set(student.headers)
        .expect(200)
    ).body.data as AttemptResult;
    expect(result).toMatchObject({ score: 6, revealed: true, canRequest: false });
    expect(result.questions.map((q) => q.earned)).toEqual([2, 3, 1, null]);
    expect(result.questions[3]).toMatchObject({
      explanation: 'Resisting change.',
      mine: { text: 'A body keeps its state of motion.' },
    });
    // Submitting twice returns the same result; answering after is refused.
    const twice = (
      await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(twice.submittedAt).toBe(result.submittedAt);
    const late = await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers })
      .expect(409);
    expect(late.body.code).toBe('ATTEMPT_FINISHED');

    const used = await http
      .post(`${path}/exams/${c.examId}/attempts`)
      .set(student.headers)
      .expect(409);
    expect(used.body.code).toBe('EXAM_ANSWERS_SEEN');
    const page = (await http.get(`${path}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(page).toMatchObject({
      canStart: false,
      bestScore: 6,
      openAttemptId: null,
      answersSeen: true,
    });
    expect(page.attempts).toEqual([expect.objectContaining({ number: 1, score: 6, maxScore: 10 })]);

    // The teacher sees how many attempts were finished.
    const detail = (await http.get(`${api}/exams/${c.examId}`).set(c.teacher.headers).expect(200))
      .body.data as ExamDetail;
    expect(detail.attemptCount).toBe(1);
    const away = await owner.pool.query<{ away_count: number }>(
      `select away_count from exam_attempts where id = $1`,
      [view.id],
    );
    expect(away.rows[0].away_count).toBe(1);
  });

  it('shows the right answers when asked, and then takes no more attempts (D90)', async () => {
    const c = await liveExam({ maxAttempts: 3 });
    const student = await holder(c);
    const path = learn(c.teacher.slug);
    const take = async () => {
      const view = (
        await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
      ).body.data as AttemptView;
      return view;
    };
    const finish = async (view: AttemptView) =>
      (await http.post(`${path}/attempts/${view.id}/submit`).set(student.headers).expect(200)).body
        .data as AttemptResult;
    const first = await take();
    expect(await finish(first)).toMatchObject({
      revealed: false,
      canRequest: true,
      attemptsLeft: 2,
    });
    // Not while another attempt is going on.
    const second = await take();
    const busy = await http
      .post(`${path}/attempts/${first.id}/answers-request`)
      .set(student.headers)
      .expect(409);
    expect(busy.body.code).toBe('ATTEMPT_IN_PROGRESS');
    await finish(second);
    const shown = (
      await http
        .post(`${path}/attempts/${first.id}/answers-request`)
        .set(student.headers)
        .expect(200)
    ).body.data as AttemptResult;
    expect(shown).toMatchObject({ revealed: true, canRequest: false });
    expect(shown.questions).toHaveLength(4);
    // Every attempt shows them now, and no attempt starts again.
    const other = (
      await http.get(`${path}/attempts/${second.id}/result`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(other.revealed).toBe(true);
    const refused = await http
      .post(`${path}/exams/${c.examId}/attempts`)
      .set(student.headers)
      .expect(409);
    expect(refused.body.code).toBe('EXAM_ANSWERS_SEEN');
    const page = (await http.get(`${path}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(page).toMatchObject({ canStart: false, answersSeen: true });

    // An exam that never shows them cannot be asked.
    const never = await liveExam({ reveal: 'NEVER' });
    const s2 = await holder(never);
    const p2 = learn(never.teacher.slug);
    const v2 = (await http.post(`${p2}/exams/${never.examId}/attempts`).set(s2.headers).expect(200))
      .body.data as AttemptView;
    await http.post(`${p2}/attempts/${v2.id}/submit`).set(s2.headers).expect(200);
    await http.post(`${p2}/attempts/${v2.id}/answers-request`).set(s2.headers).expect(404);
  });

  it('keeps the time on the server and closes an attempt when it runs out', async () => {
    // Reveal after closing, with no closing time set: nothing is revealed.
    const c = await liveExam({ durationMinutes: 30, maxAttempts: 2, reveal: 'AFTER_CLOSE' });
    const student = await holder(c);
    const path = learn(c.teacher.slug);
    const view = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    const left = new Date(view.deadlineAt!).getTime() - new Date(view.serverNow).getTime();
    expect(left).toBe(30 * 60_000);
    const answers = rightAnswers(view);
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: answers.slice(0, 1) })
      .expect(200);

    const endIn = (seconds: number) =>
      owner.pool.query(
        `update exam_attempts set deadline_at = now() + make_interval(secs => $2) where id = $1`,
        [view.id, seconds],
      );
    // Answers that arrive shortly after the time, after a lost connection, still count.
    await endIn(-30);
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: answers.slice(2, 3) })
      .expect(200);
    // Past the grace they are refused and the attempt is closed with what was saved.
    await endIn(-120);
    const late = await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(student.headers)
      .send({ answers: answers.slice(1, 2) })
      .expect(409);
    expect(late.body.code).toBe('ATTEMPT_FINISHED');
    const result = (
      await http.get(`${path}/attempts/${view.id}/result`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(result).toMatchObject({
      score: 3,
      maxScore: 10,
      pendingEssays: 0,
      byTimer: true,
      revealed: false,
      revealAt: null,
      questions: [],
    });

    // A second attempt left open is closed the next time the page is read, with no job running.
    const second = (
      await http.post(`${path}/exams/${c.examId}/attempts`).set(student.headers).expect(200)
    ).body.data as AttemptView;
    expect(second.number).toBe(2);
    await owner.pool.query(
      `update exam_attempts set deadline_at = now() - interval '5 minutes' where id = $1`,
      [second.id],
    );
    const page = (await http.get(`${path}/exams/${c.examId}`).set(student.headers).expect(200)).body
      .data as StudentExam;
    expect(page).toMatchObject({ openAttemptId: null, canStart: false, bestScore: 3 });
    expect(page.attempts.map((a) => [a.number, a.score, !!a.submittedAt])).toEqual([
      [1, 3, true],
      [2, 0, true],
    ]);
  });

  it('opens and closes on time, and ends an attempt at the closing time', async () => {
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const later = await liveExam({ opensAt: soon });
    const student = await holder(later);
    const notYet = await http
      .post(`${learn(later.teacher.slug)}/exams/${later.examId}/attempts`)
      .set(student.headers)
      .expect(409);
    expect(notYet.body.code).toBe('EXAM_NOT_OPEN');

    const closesAt = new Date(Date.now() + 10 * 60_000);
    const closing = await liveExam({ durationMinutes: 60, closesAt: closesAt.toISOString() });
    const s = await holder(closing);
    const view = (
      await http
        .post(`${learn(closing.teacher.slug)}/exams/${closing.examId}/attempts`)
        .set(s.headers)
        .expect(200)
    ).body.data as AttemptView;
    // The closing time comes before the hour is over.
    expect(new Date(view.deadlineAt!).getTime()).toBe(closesAt.getTime());
  });

  it('gives one attempt to a student who starts twice at once, and serves many students at once', async () => {
    const c = await liveExam({ maxAttempts: 3 });
    const path = `${learn(c.teacher.slug)}/exams/${c.examId}/attempts`;
    const student = await holder(c);
    const twice = await Promise.all(
      Array.from({ length: 5 }, () => http.post(path).set(student.headers)),
    );
    expect(twice.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(twice.map((r) => (r.body as { data: AttemptView }).data.id)).size).toBe(1);

    const many = [];
    for (let i = 0; i < 12; i++) many.push(await holder(c));
    const started = Date.now();
    const all = await Promise.all(many.map((m) => http.post(path).set(m.headers)));
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(new Set(all.map((r) => (r.body as { data: AttemptView }).data.id)).size).toBe(12);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
