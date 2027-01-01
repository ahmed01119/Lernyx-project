import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AssignmentDetail,
  AttemptResult,
  AttemptView,
  CourseDetail,
  ExamResults,
  GradingPage,
  HandInItem,
  HandInPage,
  LearnLesson,
  MyResult,
  PublicCourse,
  StudentAssignment,
  StudentExamMark,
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
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-handin-'));

// Assignments over HTTP. Answer sheets (M3.5a): settings, access, sending and sending again, late
// hand-ins, files counted in the teacher's storage, marking, and removing with the outline.
// Questions (M3.5b, D89, D90): answers changed until the due time, the mark and right answers
// after it, a final send without one, and assignment marks in the results.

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
  id: `assign-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: assignments', () => {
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
    const identifier = `user${n}.assignments@example.com`;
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
    const slug = `assign-teacher-${next()}`;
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

  /** A live course with a lesson and an answer-sheet assignment, and the given settings. */
  async function liveAssignment(settings: Record<string, unknown> = {}) {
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
        .send({ unitId, title: 'Page 40', kind: 'ASSIGNMENT' })
        .expect(201)
    ).body.data as CourseDetail;
    const [lesson, item] = built.units[0].lessons;
    let assignment = (await http.get(`${api}/assignments/${item.id}`).set(headers).expect(200)).body
      .data as AssignmentDetail;
    assignment = (
      await http
        .patch(`${api}/assignments/${item.id}`)
        .set(headers)
        .send({
          version: assignment.version,
          type: 'UPLOAD',
          title: 'Page 40',
          instructions: 'Solve the exercises on page 40.',
          maxScore: 10,
          dueAt: null,
          acceptLate: true,
          ...settings,
        })
        .expect(200)
    ).body.data as AssignmentDetail;
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    return { teacher, course, lesson, assignment, id: item.id };
  }

  async function holder(c: Awaited<ReturnType<typeof liveAssignment>>) {
    const student = await signUp('STUDENT');
    await http
      .post(`${api}/access`)
      .set(c.teacher.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: null,
      })
      .expect(201);
    return { ...student, headers: as(student.token) };
  }

  const png = () =>
    sharp({ create: { width: 40, height: 60, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

  function send(
    c: Awaited<ReturnType<typeof liveAssignment>>,
    headers: Record<string, string>,
    files: { bytes: Buffer; name: string }[],
  ) {
    let req = http.post(`${learn(c.teacher.slug)}/assignments/${c.id}/hand-in`).set(headers);
    for (const f of files) req = req.attach('files', f.bytes, f.name);
    return req;
  }

  async function usedBytes(workspaceId: string): Promise<number> {
    const { rows } = await owner.pool.query<{ n: string | null }>(
      `select sum(size_bytes) as n from media_assets where workspace_id = $1 and deleted_at is null`,
      [workspaceId],
    );
    return Number(rows[0].n ?? 0);
  }

  it('shows an assignment in the outline, on the course page and to students', async () => {
    const c = await liveAssignment({ dueAt: '2030-01-01T10:00:00.000Z' });
    expect(c.assignment).toMatchObject({
      type: 'UPLOAD',
      maxScore: 10,
      dueAt: '2030-01-01T10:00:00.000Z',
      acceptLate: true,
      instructions: 'Solve the exercises on page 40.',
      handIns: { total: 0, waiting: 0, marked: 0, late: 0 },
    });
    const course = (await http.get(`${api}/courses/${c.course.id}`).set(c.teacher.headers)).body
      .data as CourseDetail;
    expect(course).toMatchObject({ lessonCount: 1, examCount: 0, assignmentCount: 1 });
    expect(course.units[0].lessons[1]).toMatchObject({
      kind: 'ASSIGNMENT',
      exam: null,
      assignment: { type: 'UPLOAD', maxScore: 10, waiting: 0 },
    });

    const page = (
      await http.get(`/api/v1/public/teachers/${c.teacher.slug}/courses/${c.course.id}`).expect(200)
    ).body.data as PublicCourse;
    expect(page.units[0].lessons.map((l) => l.kind)).toEqual(['LESSON', 'ASSIGNMENT']);

    // A student without the course sees it locked and cannot send.
    const stranger = await signUp('STUDENT');
    const locked = (
      await http
        .get(`${learn(c.teacher.slug)}/assignments/${c.id}`)
        .set(as(stranger.token))
        .expect(200)
    ).body.data as StudentAssignment;
    expect(locked).toMatchObject({ locked: true, canHandIn: false, handIn: null });
    const refused = await send(c, as(stranger.token), [{ bytes: pdf, name: 'a.pdf' }]).expect(403);
    expect(refused.body.code).toBe('ASSIGNMENT_LOCKED');

    // The lesson page lists it with the lessons.
    const student = await holder(c);
    const lesson = (
      await http
        .get(`${learn(c.teacher.slug)}/lessons/${c.lesson.id}`)
        .set(student.headers)
        .expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons.map((l) => [l.kind, l.completed])).toEqual([
      ['LESSON', false],
      ['ASSIGNMENT', false],
    ]);

    // The team previews it and cannot send.
    const preview = (
      await http
        .get(`${learn(c.teacher.slug)}/assignments/${c.id}`)
        .set(as(c.teacher.token))
        .expect(200)
    ).body.data as StudentAssignment;
    expect(preview).toMatchObject({ preview: true, canHandIn: false });
    await send(c, as(c.teacher.token), [{ bytes: pdf, name: 'a.pdf' }]).expect(403);
  });

  it('takes a hand-in, sends it again and marks it', async () => {
    const c = await liveAssignment({ dueAt: '2030-01-01T10:00:00.000Z' });
    const student = await holder(c);
    const L = `${learn(c.teacher.slug)}/assignments/${c.id}`;
    const before = await usedBytes(c.teacher.workspaceId);

    // Only pictures and PDFs, 1 to 5 files.
    const bad = await send(c, student.headers, [
      { bytes: Buffer.from('not a picture'), name: 'a.txt' },
    ]).expect(422);
    expect(bad.body.code).toBe('HAND_IN_FILE_INVALID');
    await send(c, student.headers, []).expect(400);
    const six = Array.from({ length: 6 }, (_, i) => ({ bytes: pdf, name: `${i}.pdf` }));
    await send(c, student.headers, six).expect(400);

    const first = (
      await send(c, student.headers, [
        { bytes: await png(), name: 'page.png' },
        { bytes: pdf, name: 'rest.pdf' },
      ]).expect(200)
    ).body.data as StudentAssignment;
    expect(first.handIn).toMatchObject({ late: false, sends: 1, score: null, markedAt: null });
    expect(first.handIn!.files.map((f) => [f.fileName, f.contentType])).toEqual([
      ['page-1.jpg', 'image/jpeg'],
      ['file-2.pdf', 'application/pdf'],
    ]);
    expect(first.canHandIn).toBe(true);
    // Counted in the teacher's storage.
    const afterFirst = await usedBytes(c.teacher.workspaceId);
    expect(afterFirst).toBeGreaterThan(before);

    // The student opens their own file; another student cannot.
    const fileId = first.handIn!.files[1].id;
    const link = await http.get(`${L}/files/${fileId}`).set(student.headers).expect(200);
    expect(link.body.data.url).toEqual(expect.any(String));
    const other = await holder(c);
    await http.get(`${L}/files/${fileId}`).set(other.headers).expect(404);

    // Sending again replaces the files; the old ones are removed.
    const second = (await send(c, student.headers, [{ bytes: pdf, name: 'all.pdf' }]).expect(200))
      .body.data as StudentAssignment;
    expect(second.handIn).toMatchObject({ sends: 2 });
    expect(second.handIn!.files).toHaveLength(1);
    expect(await usedBytes(c.teacher.workspaceId)).toBe(before + pdf.length);

    // The teacher's queue and the outline count it.
    const queue = (await http.get(`${api}/hand-ins`).set(c.teacher.headers).expect(200)).body
      .data as HandInPage;
    expect(queue.total).toBe(1);
    expect(queue.assignments).toEqual([
      { id: c.id, title: 'Page 40', courseTitle: 'Physics, term one', pending: 1 },
    ]);
    const item = queue.items[0];
    expect(item).toMatchObject({ late: false, sends: 2, maxScore: 10, score: null });
    const team = await http
      .get(`${api}/hand-ins/files/${item.files[0].id}`)
      .set(c.teacher.headers)
      .expect(200);
    expect(team.body.data.url).toEqual(expect.any(String));

    // Marks within 0..10, on the version the teacher saw.
    await http
      .put(`${api}/hand-ins/${item.id}`)
      .set(c.teacher.headers)
      .send({ score: 11, note: '', version: item.version })
      .expect(400);
    await http
      .put(`${api}/hand-ins/${item.id}`)
      .set(c.teacher.headers)
      .send({ score: 8, note: '', version: item.version - 1 })
      .expect(409);
    const marked = (
      await http
        .put(`${api}/hand-ins/${item.id}`)
        .set(c.teacher.headers)
        .send({ score: 8, note: 'Check exercise 3.', version: item.version })
        .expect(200)
    ).body.data as HandInItem;
    expect(marked).toMatchObject({ score: 8, note: 'Check exercise 3.' });
    expect(marked.markedAt).not.toBeNull();
    const left = (await http.get(`${api}/hand-ins`).set(c.teacher.headers).expect(200)).body
      .data as HandInPage;
    expect(left.total).toBe(0);

    // The student sees the marks and the note, and can no longer send.
    const page = (await http.get(L).set(student.headers).expect(200)).body
      .data as StudentAssignment;
    expect(page.handIn).toMatchObject({ score: 8, note: 'Check exercise 3.' });
    expect(page.canHandIn).toBe(false);
    const again = await send(c, student.headers, [{ bytes: pdf, name: 'x.pdf' }]).expect(409);
    expect(again.body.code).toBe('HAND_IN_MARKED');

    const detail = (await http.get(`${api}/assignments/${c.id}`).set(c.teacher.headers)).body
      .data as AssignmentDetail;
    expect(detail.handIns).toEqual({ total: 1, waiting: 0, marked: 1, late: 0 });
  });

  it('marks late hand-ins, and refuses them once the teacher closes them', async () => {
    const c = await liveAssignment({ dueAt: '2020-01-01T10:00:00.000Z', acceptLate: true });
    const student = await holder(c);
    const open = (
      await http
        .get(`${learn(c.teacher.slug)}/assignments/${c.id}`)
        .set(student.headers)
        .expect(200)
    ).body.data as StudentAssignment;
    expect(open).toMatchObject({ lateNow: true, canHandIn: true });
    const late = (await send(c, student.headers, [{ bytes: pdf, name: 'a.pdf' }]).expect(200)).body
      .data as StudentAssignment;
    expect(late.handIn!.late).toBe(true);

    const detail = (await http.get(`${api}/assignments/${c.id}`).set(c.teacher.headers)).body
      .data as AssignmentDetail;
    await http
      .patch(`${api}/assignments/${c.id}`)
      .set(c.teacher.headers)
      .send({
        version: detail.version,
        type: 'UPLOAD',
        title: 'Page 40',
        instructions: '',
        maxScore: 10,
        dueAt: '2020-01-01T10:00:00.000Z',
        acceptLate: false,
      })
      .expect(200);
    const other = await holder(c);
    const closed = (
      await http
        .get(`${learn(c.teacher.slug)}/assignments/${c.id}`)
        .set(other.headers)
        .expect(200)
    ).body.data as StudentAssignment;
    expect(closed).toMatchObject({ lateNow: true, canHandIn: false, handIn: null });
    const refused = await send(c, other.headers, [{ bytes: pdf, name: 'a.pdf' }]).expect(409);
    expect(refused.body.code).toBe('ASSIGNMENT_CLOSED');
  });

  it('frees the hand-ins storage when the assignment is deleted', async () => {
    const c = await liveAssignment();
    const student = await holder(c);
    const before = await usedBytes(c.teacher.workspaceId);
    await send(c, student.headers, [{ bytes: pdf, name: 'a.pdf' }]).expect(200);
    expect(await usedBytes(c.teacher.workspaceId)).toBe(before + pdf.length);
    await http.delete(`${api}/lessons/${c.id}`).set(c.teacher.headers).expect(200);
    expect(await usedBytes(c.teacher.workspaceId)).toBe(before);
    await http.get(`${api}/assignments/${c.id}`).set(c.teacher.headers).expect(404);
  });
  /** Turns the assignment into questions: a choice worth 2 and a written answer worth 3. */
  async function withQuestions(
    c: Awaited<ReturnType<typeof liveAssignment>>,
    settings: Record<string, unknown> = {},
  ) {
    const { headers } = c.teacher;
    const current = (await http.get(`${api}/assignments/${c.id}`).set(headers).expect(200)).body
      .data as AssignmentDetail;
    const detail = (
      await http
        .patch(`${api}/assignments/${c.id}`)
        .set(headers)
        .send({
          version: current.version,
          type: 'QUESTIONS',
          title: 'Page 40',
          instructions: 'Answer the questions.',
          maxScore: 10,
          dueAt: current.dueAt,
          acceptLate: current.acceptLate,
          ...settings,
        })
        .expect(200)
    ).body.data as AssignmentDetail;
    expect(detail).toMatchObject({ type: 'QUESTIONS', maxScore: 0, typeLocked: false });
    // Students do not see it before it has questions.
    const early = await holder(c);
    await http
      .get(`${learn(c.teacher.slug)}/assignments/${c.id}`)
      .set(early.headers)
      .expect(404);
    for (const q of [
      {
        kind: 'SINGLE',
        body: 'Unit of speed?',
        points: 2,
        options: [
          { body: 'm/s', isCorrect: true },
          { body: 'kg', isCorrect: false },
        ],
      },
      { kind: 'ESSAY', body: 'Explain inertia.', points: 3 },
    ]) {
      await http.post(`${api}/exams/${c.id}/questions`).set(headers).send(q).expect(201);
    }
    return detail;
  }

  const start = (c: { teacher: { slug: string }; id: string }, headers: Record<string, string>) =>
    http.post(`${learn(c.teacher.slug)}/exams/${c.id}/attempts`).set(headers);

  async function answer(
    c: { teacher: { slug: string } },
    headers: Record<string, string>,
    view: AttemptView,
    right: boolean,
  ) {
    const [choice, essay] = view.questions;
    const pick = choice.options.find((o) => (o.body === 'm/s') === right)!.id;
    const path = learn(c.teacher.slug);
    await http
      .put(`${path}/attempts/${view.id}/answers`)
      .set(headers)
      .send({
        answers: [
          { questionId: choice.id, optionIds: [pick] },
          { questionId: essay.id, text: 'A body keeps its motion.' },
        ],
      })
      .expect(200);
    return (await http.post(`${path}/attempts/${view.id}/submit`).set(headers).expect(200)).body
      .data as AttemptResult;
  }

  it('takes questions, changes them until the due time, and shows the mark after it', async () => {
    const due = new Date(Date.now() + 3600_000).toISOString();
    const c = await liveAssignment({ dueAt: due });
    await withQuestions(c);
    const { headers } = c.teacher;
    const path = learn(c.teacher.slug);
    const course = (await http.get(`${api}/courses/${c.course.id}`).set(headers)).body
      .data as CourseDetail;
    expect(course.units[0].lessons[1].assignment).toMatchObject({
      type: 'QUESTIONS',
      maxScore: 5,
      questionCount: 2,
    });
    // Its settings are the assignment's, not an exam's.
    await http
      .patch(`${api}/exams/${c.id}`)
      .set(headers)
      .send({
        version: 1,
        title: 'Page 40',
        instructions: '',
        durationMinutes: null,
        opensAt: null,
        closesAt: null,
        maxAttempts: 1,
        shuffleQuestions: false,
        shuffleOptions: false,
        reveal: 'ON_REQUEST',
      })
      .expect(404);

    const student = await holder(c);
    const page = (await http.get(`${path}/assignments/${c.id}`).set(student.headers).expect(200))
      .body.data as StudentAssignment;
    expect(page).toMatchObject({
      type: 'QUESTIONS',
      maxScore: 5,
      canHandIn: false,
      questions: { questionCount: 2, totalPoints: 5, canAnswer: true, sent: null },
    });
    // Files are for answer sheets only.
    await send(c, student.headers, [{ bytes: pdf, name: 'a.pdf' }]).expect(400);

    const view = (await start(c, student.headers).expect(200)).body.data as AttemptView;
    expect(view).toMatchObject({ assignment: true, deadlineAt: null });
    const first = await answer(c, student.headers, view, false);
    // The mark waits for the due time (D90).
    expect(first).toMatchObject({
      assignment: true,
      scoreHidden: true,
      score: 0,
      revealed: false,
      revealAt: due,
      canRequest: false,
      questions: [],
    });
    let sent = (await http.get(`${path}/assignments/${c.id}`).set(student.headers)).body
      .data as StudentAssignment;
    expect(sent.questions?.sent).toMatchObject({
      canChange: true,
      revealed: false,
      score: null,
      late: false,
    });
    const locked = await http
      .patch(`${api}/assignments/${c.id}`)
      .set(headers)
      .send({
        version: (await http.get(`${api}/assignments/${c.id}`).set(headers)).body.data.version,
        type: 'UPLOAD',
        title: 'Page 40',
        instructions: '',
        maxScore: 10,
        dueAt: due,
        acceptLate: true,
      })
      .expect(409);
    expect(locked.body.code).toBe('ASSIGNMENT_TYPE_LOCKED');

    // Changing the answers opens them again with what was saved, ending at the due time.
    const again = (await start(c, student.headers).expect(200)).body.data as AttemptView;
    expect(again).toMatchObject({ id: view.id, deadlineAt: due });
    expect(again.answers).toHaveLength(2);
    await answer(c, student.headers, again, true);

    // The teacher marks the written answer: no more changes.
    const queue = (await http.get(`${api}/grading`).set(headers).expect(200)).body
      .data as GradingPage;
    expect(queue.exams).toEqual([
      { id: c.id, title: 'Page 40', courseTitle: 'Physics, term one', pending: 1 },
    ]);
    await http
      .put(`${api}/grading/answers/${queue.items[0].answerId}`)
      .set(headers)
      .send({ earned: 2, note: 'Good.' })
      .expect(200);
    expect((await start(c, student.headers).expect(409)).body.code).toBe('HAND_IN_MARKED');
    const detail = (await http.get(`${api}/assignments/${c.id}`).set(headers)).body
      .data as AssignmentDetail;
    expect(detail).toMatchObject({
      typeLocked: true,
      handIns: { total: 1, waiting: 0, marked: 1, late: 0 },
    });
    const card = (await http.get(`${api}/results/students/${student.userId}`).set(headers)).body
      .data as StudentExamMark[];
    expect(card).toEqual([
      expect.objectContaining({ examId: c.id, kind: 'ASSIGNMENT', best: 4, hiddenUntil: null }),
    ]);
    let mine = (await http.get('/api/v1/learn/results').set(student.headers)).body
      .data as MyResult[];
    expect(mine).toEqual([
      expect.objectContaining({ examId: c.id, kind: 'ASSIGNMENT', best: null, hiddenUntil: due }),
    ]);

    // After the due time: the mark and the right answers.
    await owner.pool.query(
      `update assignments set due_at = a.submitted_at + interval '1 millisecond'
       from exam_attempts a where a.id = $2 and lesson_id = $1`,
      [c.id, view.id],
    );
    const result = (
      await http.get(`${path}/attempts/${view.id}/result`).set(student.headers).expect(200)
    ).body.data as AttemptResult;
    expect(result).toMatchObject({ scoreHidden: false, score: 4, maxScore: 5, revealed: true });
    expect(result.questions.map((q) => q.earned)).toEqual([2, 2]);
    sent = (await http.get(`${path}/assignments/${c.id}`).set(student.headers)).body
      .data as StudentAssignment;
    expect(sent.questions?.sent).toMatchObject({ canChange: false, revealed: true, score: 4 });
    mine = (await http.get('/api/v1/learn/results').set(student.headers)).body.data as MyResult[];
    expect(mine[0]).toMatchObject({ best: 4, hiddenUntil: null, attempts: 2 });
    const results = (await http.get(`${api}/results/exams/${c.id}`).set(headers)).body
      .data as ExamResults;
    expect(results).toMatchObject({ sat: 1, totalPoints: 5 });
    expect(results.students[0]).toMatchObject({ best: 4, late: false });

    // Sent answers finish it in a fixed order.
    const lesson = (
      await http.get(`${path}/lessons/${c.lesson.id}`).set(student.headers).expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons[1]).toMatchObject({ kind: 'ASSIGNMENT', completed: true });
  });

  it('makes a send final without a due time, and ends closed answers at the due time', async () => {
    const c = await liveAssignment();
    await withQuestions(c);
    const student = await holder(c);
    const view = (await start(c, student.headers).expect(200)).body.data as AttemptView;
    const result = await answer(c, student.headers, view, true);
    expect(result).toMatchObject({
      scoreHidden: false,
      score: 2,
      pendingEssays: 1,
      revealed: true,
    });
    expect((await start(c, student.headers).expect(409)).body.code).toBe('ASSIGNMENT_CLOSED');

    const due = new Date(Date.now() + 3600_000).toISOString();
    const d = await liveAssignment({ dueAt: due, acceptLate: false });
    await withQuestions(d);
    const other = await holder(d);
    const open = (await start(d, other.headers).expect(200)).body.data as AttemptView;
    expect(open.deadlineAt).toBe(due);
    // The due time passes while it is open: what was saved is sent, on time.
    await owner.pool.query(
      `update assignments set due_at = now() - interval '2 minutes' where lesson_id = $1`,
      [d.id],
    );
    await owner.pool.query(
      `update exam_attempts set deadline_at = s.due_at
       from assignments s where s.lesson_id = $2 and exam_attempts.id = $1`,
      [open.id, d.id],
    );
    const page = (
      await http
        .get(`${learn(d.teacher.slug)}/assignments/${d.id}`)
        .set(other.headers)
        .expect(200)
    ).body.data as StudentAssignment;
    expect(page.questions).toMatchObject({
      openAttemptId: null,
      canAnswer: false,
      sent: { late: false, canChange: false, revealed: true, score: 0 },
    });
    // A student who never started cannot start late.
    const late = await holder(d);
    expect((await start(d, late.headers).expect(409)).body.code).toBe('ASSIGNMENT_CLOSED');
  });
});
