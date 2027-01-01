import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { BankPage, BankQuestion, CourseDetail, ExamDetail } from '@edu/shared';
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
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// The question bank over HTTP (M9.1, D116): keeping questions, finding them, copying to and from exams.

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
  id: `bank-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: the question bank (M9.1)', () => {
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
    const identifier = `user${n}.bank@example.com`;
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
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `bank-teacher-${next()}` })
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

  const inBank = (more: object = {}) => ({ ...single, gradeLevelId, subjectId, ...more });
  const BANK = '/api/v1/workspace/questions';

  async function keep(headers: Record<string, string>, more: object = {}) {
    return (await http.post(BANK).set(headers).send(inBank(more)).expect(201)).body
      .data as BankQuestion;
  }

  async function find(headers: Record<string, string>, query: object = {}) {
    return (await http.get(BANK).query(query).set(headers).expect(200)).body.data as BankPage;
  }

  const picture = () =>
    sharp({ create: { width: 200, height: 100, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();

  it('keeps questions and finds them by text, kind, topic and difficulty', async () => {
    const { headers } = await teacherWorkspace();
    const bad = await http
      .post(BANK)
      .set(headers)
      .send(inBank({ topic: 'x'.repeat(81), options: [] }))
      .expect(400);
    expect([...new Set(bad.body.errors.map((e: { field: string }) => e.field))].sort()).toEqual([
      'options',
      'topic',
    ]);
    const wrongGrade = await http
      .post(BANK)
      .set(headers)
      .send(inBank({ gradeLevelId: '019a0000-0000-7000-8000-000000000000' }))
      .expect(400);
    expect(wrongGrade.body.errors).toEqual([{ field: 'gradeLevelId', code: 'INVALID' }]);

    const speed = await keep(headers, { topic: '  Unit  one ', difficulty: 'EASY' });
    expect(speed).toMatchObject({ topic: 'Unit one', difficulty: 'EASY', points: 2, usedIn: 0 });
    expect(speed.options.map((o) => [o.body, o.isCorrect])).toEqual([
      ['m/s', true],
      ['kg', false],
    ]);
    const light = await keep(headers, {
      kind: 'TRUE_FALSE',
      body: '100% of light is a wave.',
      options: [],
      answer: false,
      topic: 'Light',
    });

    const all = await find(headers);
    expect(all.items.map((q) => q.id)).toEqual([light.id, speed.id]);
    expect(all).toMatchObject({ total: 2, page: 1, topics: ['Light', 'Unit one'] });
    for (const [query, id] of [
      [{ q: 'UNIT OF' }, speed.id],
      [{ q: '100%' }, light.id],
      [{ kind: 'TRUE_FALSE' }, light.id],
      [{ topic: 'Unit one' }, speed.id],
      [{ difficulty: 'EASY', subjectId, gradeLevelId }, speed.id],
    ] as const) {
      expect((await find(headers, query)).items.map((q) => q.id)).toEqual([id]);
    }
    expect((await find(headers, { q: '_' })).total).toBe(0);

    const edited = (
      await http
        .put(`${BANK}/${speed.id}`)
        .set(headers)
        .send(inBank({ body: 'The unit of force?', points: 5 }))
        .expect(200)
    ).body.data as BankQuestion;
    expect(edited).toMatchObject({ body: 'The unit of force?', points: 5, topic: null });
    await http.delete(`${BANK}/${light.id}`).set(headers).expect(204);
    expect((await find(headers)).total).toBe(1);
  });

  it('copies questions into an exam, which the bank then never changes', async () => {
    const { headers } = await teacherWorkspace();
    const { examId } = await examIn(headers);
    const url = `/api/v1/workspace/exams/${examId}/questions`;
    const first = await keep(headers);
    const second = await keep(headers, { body: 'And of mass?', points: 4 });
    await http
      .put(`${BANK}/${first.id}/image`)
      .set(headers)
      .set('Content-Type', 'image/png')
      .send(await picture())
      .expect(200);

    const add = (questionIds: string[]) =>
      http.post(`${url}/from-bank`).set(headers).send({ questionIds });
    const exam = (await add([second.id, first.id]).expect(201)).body.data as ExamDetail;
    expect(exam.questions.map((q) => [q.body, q.points, q.bankQuestionId])).toEqual([
      ['And of mass?', 4, second.id],
      ['What is the unit of speed?', 2, first.id],
    ]);
    expect(exam.questions[1].options.map((o) => [o.body, o.isCorrect])).toEqual([
      ['m/s', true],
      ['kg', false],
    ]);
    const bankImage = (await find(headers, { q: 'speed' })).items[0].imageUrl!;
    const examImage = exam.questions[1].imageUrl!;
    expect(examImage).not.toBe(bankImage);
    await http.get(examImage).expect(200);

    // Asked for again: nothing is added twice.
    expect(((await add([first.id]).expect(201)).body.data as ExamDetail).questions).toHaveLength(2);
    expect((await find(headers, { q: 'speed' })).items[0].usedIn).toBe(1);

    // Changed and deleted in the bank: the exam keeps what it had, picture included.
    await http
      .put(`${BANK}/${second.id}`)
      .set(headers)
      .send(inBank({ body: 'Changed' }))
      .expect(200);
    await http.delete(`${BANK}/${first.id}`).set(headers).expect(204);
    await http.get(bankImage).expect(404);
    await http.get(examImage).expect(200);
    const after = (await http.get(`/api/v1/workspace/exams/${examId}`).set(headers).expect(200))
      .body.data as ExamDetail;
    expect(after.questions.map((q) => [q.body, q.bankQuestionId])).toEqual([
      ['And of mass?', second.id],
      ['What is the unit of speed?', null],
    ]);

    // Taken out of the exam: the bank keeps its own.
    await http.delete(`${url}/${after.questions[0].id}`).set(headers).expect(200);
    expect((await find(headers)).items.map((q) => [q.id, q.usedIn])).toEqual([[second.id, 0]]);
    expect((await add([first.id]).expect(404)).body.code).toBe('QUESTION_NOT_FOUND');
  });

  it('refuses to go past the questions an exam holds', async () => {
    const { headers, workspaceId } = await teacherWorkspace();
    const { examId } = await examIn(headers);
    const url = `/api/v1/workspace/exams/${examId}/questions`;
    await http.post(url).set(headers).send(single).expect(201);
    await owner.pool.query(
      `with q as (
         insert into questions (workspace_id, kind, body, created_by_user_id)
         select w.id, 'ESSAY', 'Essay ' || n, w.owner_user_id
         from workspaces w, generate_series(1, 198) n where w.id = $1 returning id)
       insert into exam_questions (workspace_id, exam_id, question_id, points, position)
       select $1, $2, id, 1, row_number() over () from q`,
      [workspaceId, examId],
    );
    const ids = [(await keep(headers)).id, (await keep(headers)).id];
    const add = (questionIds: string[]) =>
      http.post(`${url}/from-bank`).set(headers).send({ questionIds });
    expect((await add(ids).expect(409)).body.code).toBe('EXAM_LIMIT_REACHED');
    expect((await add([ids[0]]).expect(201)).body.data.questions).toHaveLength(200);
  });

  it('keeps a question of an exam in the bank, once', async () => {
    const { headers } = await teacherWorkspace();
    const { examId } = await examIn(headers);
    const url = `/api/v1/workspace/exams/${examId}/questions`;
    const { questions } = (await http.post(url).set(headers).send(single).expect(201)).body
      .data as ExamDetail;
    await http
      .put(`${url}/${questions[0].id}/image`)
      .set(headers)
      .set('Content-Type', 'image/png')
      .send(await picture())
      .expect(200);
    const save = () =>
      http
        .post(`${url}/${questions[0].id}/bank`)
        .set(headers)
        .send({ topic: 'Motion', difficulty: 'HARD' });
    const saved = (await save().expect(201)).body.data as ExamDetail;
    const [kept] = (await find(headers)).items;
    expect(saved.questions[0].bankQuestionId).toBe(kept.id);
    expect(kept).toMatchObject({
      body: single.body,
      points: 2,
      gradeLevelId,
      subjectId,
      topic: 'Motion',
      difficulty: 'HARD',
      usedIn: 1,
    });
    expect((await save().expect(409)).body.code).toBe('QUESTION_IN_BANK');

    // The exam goes; the bank's question and its picture stay.
    await http.delete(`/api/v1/workspace/lessons/${examId}`).set(headers).expect(200);
    await http.get(kept.imageUrl!).expect(200);
    expect((await find(headers)).items[0]).toMatchObject({ id: kept.id, usedIn: 0 });
  });

  it('is closed to other workspaces and to students', async () => {
    const mine = await teacherWorkspace();
    const other = await teacherWorkspace();
    const question = await keep(mine.headers);
    const { examId } = await examIn(other.headers);
    expect((await find(other.headers)).total).toBe(0);
    await http.put(`${BANK}/${question.id}`).set(other.headers).send(inBank()).expect(404);
    await http.delete(`${BANK}/${question.id}`).set(other.headers).expect(404);
    await http
      .post(`/api/v1/workspace/exams/${examId}/questions/from-bank`)
      .set(other.headers)
      .send({ questionIds: [question.id] })
      .expect(404);
    // An exam's own question is not reached through the bank.
    const { questions } = (
      await http
        .post(`/api/v1/workspace/exams/${examId}/questions`)
        .set(other.headers)
        .send(single)
        .expect(201)
    ).body.data as ExamDetail;
    await http.delete(`${BANK}/${questions[0].id}`).set(other.headers).expect(404);
    const student = await signUp('STUDENT');
    await http.get(BANK).set(as(student.token, mine.workspaceId)).expect(404);
  });
});
