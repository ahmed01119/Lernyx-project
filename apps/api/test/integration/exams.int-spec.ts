import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, ExamDetail } from '@edu/shared';
import sharp from 'sharp';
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
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Exams over HTTP (M3.1): an exam in the outline, its settings and questions, pictures, isolation.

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
  id: `exams-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: building exams', () => {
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
    const identifier = `user${n}.exams@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `exams-teacher-${next()}` })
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

  async function examIn(headers: Record<string, string>) {
    const course = await createCourse(headers);
    const base = `/api/v1/workspace/courses/${course.id}`;
    const withUnit = (await http.post(`${base}/units`).set(headers).send({ title: 'Motion' })).body
      .data as CourseDetail;
    const unitId = withUnit.units[0].id;
    await http.post(`${base}/lessons`).set(headers).send({ unitId, title: 'Speed' }).expect(201);
    const built = (
      await http
        .post(`${base}/lessons`)
        .set(headers)
        .send({ unitId, title: 'Motion quiz', kind: 'EXAM' })
        .expect(201)
    ).body.data as CourseDetail;
    return { course: built, base, examId: built.units[0].lessons[1].id };
  }

  const single = {
    kind: 'SINGLE',
    body: 'What is the unit of speed?',
    points: 2,
    options: [
      { body: 'm/s', isCorrect: true },
      { body: 'kg', isCorrect: false },
    ],
  };

  it('puts an exam in the outline and keeps its settings', async () => {
    const { headers } = await teacherWorkspace();
    const { course, examId } = await examIn(headers);
    expect(course).toMatchObject({ lessonCount: 1, examCount: 1 });
    expect(course.units[0].lessons.map((l) => [l.kind, l.exam])).toEqual([
      ['LESSON', null],
      ['EXAM', { questionCount: 0, totalPoints: 0, durationMinutes: null, afterMediaId: null }],
    ]);

    const exam = (await http.get(`/api/v1/workspace/exams/${examId}`).set(headers).expect(200)).body
      .data as ExamDetail;
    expect(exam).toMatchObject({
      id: examId,
      courseId: course.id,
      unitTitle: 'Motion',
      maxAttempts: 1,
      reveal: 'AFTER_CLOSE',
      version: 1,
      questions: [],
    });
    expect(exam.item).toMatchObject({ kind: 'EXAM', title: 'Motion quiz' });

    const settings = {
      version: 1,
      title: 'Motion, short test',
      instructions: 'Answer every question.',
      durationMinutes: 30,
      opensAt: '2027-01-10T08:00:00.000Z',
      closesAt: '2027-01-10T20:00:00.000Z',
      maxAttempts: 2,
      shuffleQuestions: true,
      shuffleOptions: false,
      reveal: 'AFTER_SUBMIT',
    };
    const wrongWindow = await http
      .patch(`/api/v1/workspace/exams/${examId}`)
      .set(headers)
      .send({ ...settings, closesAt: '2027-01-09T20:00:00.000Z' })
      .expect(400);
    expect(wrongWindow.body.errors).toEqual([{ field: 'closesAt', code: 'BEFORE_OPEN' }]);

    const saved = (
      await http.patch(`/api/v1/workspace/exams/${examId}`).set(headers).send(settings).expect(200)
    ).body.data as ExamDetail;
    expect(saved).toMatchObject({
      version: 2,
      durationMinutes: 30,
      maxAttempts: 2,
      shuffleQuestions: true,
      reveal: 'AFTER_SUBMIT',
      instructions: 'Answer every question.',
      opensAt: settings.opensAt,
    });
    expect(saved.item.title).toBe('Motion, short test');

    const stale = await http
      .patch(`/api/v1/workspace/exams/${examId}`)
      .set(headers)
      .send(settings)
      .expect(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    // A lesson is not an exam; an exam takes no video.
    const lessonId = course.units[0].lessons[0].id;
    expect(
      (await http.get(`/api/v1/workspace/exams/${lessonId}`).set(headers).expect(404)).body.code,
    ).toBe('EXAM_NOT_FOUND');
    await http
      .post(`/api/v1/workspace/lessons/${examId}/media`)
      .set(headers)
      .send({ kind: 'DOCUMENT', fileName: 'sheet.pdf', sizeBytes: 1000 })
      .expect(404);
  });

  it('writes, orders and removes questions of every kind', async () => {
    const { headers } = await teacherWorkspace();
    const { base, examId } = await examIn(headers);
    const url = `/api/v1/workspace/exams/${examId}/questions`;

    const twoRight = await http
      .post(url)
      .set(headers)
      .send({ ...single, options: single.options.map((o) => ({ ...o, isCorrect: true })) })
      .expect(400);
    expect(twoRight.body.errors).toEqual([{ field: 'options', code: 'ONE_CORRECT' }]);
    const noAnswer = await http
      .post(url)
      .set(headers)
      .send({ kind: 'TRUE_FALSE', body: 'Light is faster than sound.', points: 1 })
      .expect(400);
    expect(noAnswer.body.errors).toEqual([{ field: 'answer', code: 'REQUIRED' }]);

    await http.post(url).set(headers).send(single).expect(201);
    await http
      .post(url)
      .set(headers)
      .send({
        kind: 'MULTIPLE',
        body: 'Which are vectors?',
        points: 3,
        options: [
          { body: 'Velocity', isCorrect: true },
          { body: 'Force', isCorrect: true },
          { body: 'Mass', isCorrect: false },
        ],
      })
      .expect(201);
    await http
      .post(url)
      .set(headers)
      .send({ kind: 'TRUE_FALSE', body: 'Light is faster than sound.', points: 1, answer: true })
      .expect(201);
    const four = (
      await http
        .post(url)
        .set(headers)
        .send({
          kind: 'ESSAY',
          body: 'Explain inertia.',
          points: 4,
          explanation: 'A body keeps its state of motion.',
        })
        .expect(201)
    ).body.data as ExamDetail;
    expect(four.totalPoints).toBe(10);
    expect(four.questions.map((q) => [q.kind, q.points, q.options.length, q.answer])).toEqual([
      ['SINGLE', 2, 2, null],
      ['MULTIPLE', 3, 3, null],
      ['TRUE_FALSE', 1, 0, true],
      ['ESSAY', 4, 0, null],
    ]);

    // Edit: the single choice becomes a true/false question worth 5.
    const [first, second, third, fourth] = four.questions;
    const edited = (
      await http
        .put(`${url}/${first.id}`)
        .set(headers)
        .send({ kind: 'TRUE_FALSE', body: 'Speed is a vector.', points: 5, answer: false })
        .expect(200)
    ).body.data as ExamDetail;
    expect(edited.questions[0]).toMatchObject({ kind: 'TRUE_FALSE', answer: false, options: [] });
    expect(edited.totalPoints).toBe(13);

    // Order: stale lists are refused.
    expect(
      (
        await http
          .put(`${url}/order`)
          .set(headers)
          .send({ questionIds: [first.id, second.id] })
          .expect(409)
      ).body.code,
    ).toBe('QUESTIONS_CHANGED');
    const ordered = (
      await http
        .put(`${url}/order`)
        .set(headers)
        .send({ questionIds: [fourth.id, third.id, second.id, first.id] })
        .expect(200)
    ).body.data as ExamDetail;
    expect(ordered.questions.map((q) => q.kind)).toEqual([
      'ESSAY',
      'TRUE_FALSE',
      'MULTIPLE',
      'TRUE_FALSE',
    ]);

    // The outline counts questions and points.
    const outline = (await http.get(base).set(headers).expect(200)).body.data as CourseDetail;
    expect(outline.units[0].lessons[1].exam).toEqual({
      questionCount: 4,
      totalPoints: 13,
      durationMinutes: null,
      afterMediaId: null,
    });

    const removed = (await http.delete(`${url}/${second.id}`).set(headers).expect(200)).body
      .data as ExamDetail;
    expect(removed.questions).toHaveLength(3);
    await http.delete(`${url}/${second.id}`).set(headers).expect(404);
  });

  it('keeps a picture per question and removes it with the question or the exam', async () => {
    const { headers } = await teacherWorkspace();
    const { examId } = await examIn(headers);
    const url = `/api/v1/workspace/exams/${examId}/questions`;
    const withOne = (await http.post(url).set(headers).send(single).expect(201)).body
      .data as ExamDetail;
    const questionId = withOne.questions[0].id;
    const png = await sharp({
      create: { width: 2400, height: 800, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();

    await http
      .put(`${url}/${questionId}/image`)
      .set(headers)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('not a picture'))
      .expect(422);
    const pictured = (
      await http
        .put(`${url}/${questionId}/image`)
        .set(headers)
        .set('Content-Type', 'image/png')
        .send(png)
        .expect(200)
    ).body.data as ExamDetail;
    const imageUrl = pictured.questions[0].imageUrl!;
    expect(imageUrl).toMatch(/\/public\/photos\/.+\.webp$/);
    const stored = (await http.get(imageUrl).expect(200)).body as Buffer;
    const meta = await sharp(stored).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 1600, 533]);

    // Replacing removes the old file.
    const replaced = (
      await http
        .put(`${url}/${questionId}/image`)
        .set(headers)
        .set('Content-Type', 'image/png')
        .send(png)
        .expect(200)
    ).body.data as ExamDetail;
    await http.get(imageUrl).expect(404);
    const second = replaced.questions[0].imageUrl!;

    // Deleting the exam from the outline deletes its questions and pictures.
    await http.delete(`/api/v1/workspace/lessons/${examId}`).set(headers).expect(200);
    await http.get(second).expect(404);
    const left = await owner.pool.query(`select count(*)::int as n from questions where id = $1`, [
      questionId,
    ]);
    expect(left.rows[0].n).toBe(0);
    expect(existsSync(mediaDir)).toBe(true);
  });

  it('shows an exam only to its own workspace', async () => {
    const mine = await teacherWorkspace();
    const other = await teacherWorkspace();
    const { examId } = await examIn(mine.headers);
    await http.get(`/api/v1/workspace/exams/${examId}`).set(other.headers).expect(404);
    await http
      .post(`/api/v1/workspace/exams/${examId}/questions`)
      .set(other.headers)
      .send(single)
      .expect(404);
    const student = await signUp('STUDENT');
    await http
      .get(`/api/v1/workspace/exams/${examId}`)
      .set(as(student.token, mine.workspaceId))
      .expect(404);
  });
});
