import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ASSISTANT_CONSENT_VERSION,
  ASSISTANT_LIMITS,
  type ChildAssistant,
  type CourseDetail,
  type ExamDetail,
  type HelpRequestDetail,
  type LessonAssistant,
  type NotificationPage,
  type SafetyCase,
  type SafetyCasePage,
  type TeamConversation,
  type TeamConversationPage,
} from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { ENV } from '../../src/config/config.module.js';
import type { Env } from '../../src/config/env.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { AiNotSent } from '../../src/modules/ai/application/ai-cost.js';
import { AssistantKeeper } from '../../src/modules/assistant/application/assistant-keeper.js';
import {
  LESSON_EXPLAINER,
  type LessonBrief,
  type LessonExplainer,
  type LessonOutcome,
  type LessonReply,
} from '../../src/modules/assistant/application/lesson-explainer.port.js';
import { ConversationRepository } from '../../src/modules/assistant/infrastructure/conversation.repository.js';
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';

// The student's assistant on a lesson (M10.4b, D122): who it answers, what is sent, what happens
// to words of danger, its limits, and who reads and deletes the conversations.

class FakeExplainer implements LessonExplainer {
  readonly model = 'fake';
  readonly asked: LessonBrief[] = [];
  answer: () => Promise<LessonOutcome> = says({ about: 'LESSON', answer: 'So.', added: '' });
  price = 1000;
  ceiling(): number {
    return this.price;
  }
  explain(brief: LessonBrief): Promise<LessonOutcome> {
    this.asked.push(brief);
    return this.answer();
  }
}
const usage = { inputTokens: 10, outputTokens: 5, costMicros: 500 };
const says = (reply: LessonReply) => () =>
  Promise.resolve({ state: 'DONE' as const, reply, usage });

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
  id: `talks-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});
const YES = { on: true, guardian: true, age: true, version: ASSISTANT_CONSENT_VERSION };
const api = '/api/v1/workspace';

describe("the student's assistant: conversations", () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  const mail = new Capture<MailMessage>();
  let owner: TestDatabase;
  let env: Env;
  let subjectId: string;
  const explainer = new FakeExplainer();

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      AI_MODE: 'sample',
      AI_STUDENT_ASSISTANT: 'on',
      SAFETY_EMAIL: 'safety@example.com',
    });
    otp = new Capture<OtpMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(mail)
      .overrideProvider(LESSON_EXPLAINER)
      .useValue(explainer)
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    env = app.get<Env>(ENV);
    owner = connect(inject('ownerDatabaseUrl'));
    subjectId = (
      await owner.pool.query<{ id: string }>(`select id from subjects where code = 'PHYSICS'`)
    ).rows[0].id;
  });

  afterAll(async () => {
    delete process.env.AI_STUDENT_ASSISTANT;
    delete process.env.SAFETY_EMAIL;
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    env.AI_STUDENT_ASSISTANT = 'on';
    explainer.asked.length = 0;
    mail.sent.length = 0;
    explainer.price = 1000;
    explainer.answer = says({ about: 'LESSON', answer: 'So.', added: '' });
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT') {
    const n = next();
    const identifier = `user${n}.talks@example.com`;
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

  const grade = async (system: string, stage: string) =>
    (
      await owner.pool.query<{ id: string }>(
        `select g.id from grade_levels g join education_stages s on s.id = g.stage_id
         join education_systems y on y.id = s.system_id
         where y.code = $1 and s.code = $2 order by g.sort_order limit 1`,
        [system, stage],
      )
    ).rows[0].id;

  const setGrade = async (userId: string, system: string, stage: string) =>
    owner.pool.query(`update student_profiles set grade_level_id = $2 where user_id = $1`, [
      userId,
      await grade(system, stage),
    ]);

  async function student() {
    const s = await signUp('STUDENT');
    await setGrade(s.userId, 'GENERAL', 'SECONDARY');
    return s;
  }

  async function link(studentToken: string, parentToken: string) {
    const { code } = (
      await http.post('/api/v1/family/parents/code').set(as(studentToken)).send({}).expect(201)
    ).body.data as { code: string };
    await http.post('/api/v1/family/children').set(as(parentToken)).send({ code }).expect(201);
  }

  const read = async (parentToken: string, studentId: string) =>
    (
      await http
        .get(`/api/v1/family/children/${studentId}/assistant`)
        .set(as(parentToken))
        .expect(200)
    ).body.data as ChildAssistant;

  const put = (parentToken: string, studentId: string, body: object) =>
    http.put(`/api/v1/family/children/${studentId}/assistant`).set(as(parentToken)).send(body);

  async function teacherWorkspace() {
    const teacher = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug: `talks-teacher-${next()}` })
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
    return { ...teacher, workspaceId, headers: as(teacher.token, workspaceId) };
  }

  /** A member of the team with these permissions only. */
  async function member(headers: Record<string, string>, permissions: string[]) {
    const m = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [headers['X-Workspace-Id'], m.userId, permissions],
    );
    return as(m.token, headers['X-Workspace-Id']);
  }

  const TEXT = 'Speed is the distance covered in a unit of time. Mohamed Ali ran 100 m in 10 s.';
  const QUESTION = 'A car covers 300 metres in 15 seconds. Find its speed.';

  /** A live course with a lesson that has a text, an exam of one question, and the switch on. */
  async function ready(exam: Record<string, unknown> = {}) {
    const teacher = await teacherWorkspace();
    const { headers } = teacher;
    const { id } = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({
          title: 'Physics, term one',
          gradeLevelId: await grade('GENERAL', 'SECONDARY'),
          subjectId,
        })
        .expect(201)
    ).body.data as CourseDetail;
    const base = `${api}/courses/${id}`;
    const unitId = (
      (await http.post(`${base}/units`).set(headers).send({ title: 'Motion' })).body
        .data as CourseDetail
    ).units[0].id;
    const add = (title: string, kind: string) =>
      http.post(`${base}/lessons`).set(headers).send({ unitId, title, kind }).expect(201);
    await add('Speed', 'LESSON');
    await add('Bare', 'LESSON');
    const built = (await add('Quiz', 'EXAM')).body.data as CourseDetail;
    const [lesson, bare, quiz] = built.units[0].lessons;
    const made = (
      await http
        .post(`${api}/exams/${quiz.id}/questions`)
        .set(headers)
        .send({ kind: 'ESSAY', body: QUESTION, points: 4, explanation: '20 m/s' })
        .expect(201)
    ).body.data as ExamDetail;
    await http
      .patch(`${api}/exams/${quiz.id}`)
      .set(headers)
      .send({
        version: made.version,
        title: 'Quiz',
        instructions: '',
        durationMinutes: null,
        opensAt: null,
        closesAt: null,
        maxAttempts: 1,
        shuffleQuestions: false,
        shuffleOptions: false,
        reveal: 'ON_REQUEST',
        ...exam,
      })
      .expect(200);
    await http
      .put(`${api}/lessons/${lesson.id}/assistant-text`)
      .set(headers)
      .send({ body: TEXT, version: lesson.version })
      .expect(200);
    await http.put(`${api}/assistant`).set(headers).send({ enabled: true }).expect(204);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        teacher.workspaceId,
      ])
    ).rows[0].slug;
    return { ...teacher, courseId: id, lesson, bare, quiz, slug };
  }
  type Ready = Awaited<ReturnType<typeof ready>>;

  const give = (c: Ready, email: string) =>
    http
      .post(`${api}/access`)
      .set(c.headers)
      .send({ identifier: email, target: { kind: 'COURSE', id: c.courseId }, endsOn: null })
      .expect(201);

  /** A secondary student of the course, with a parent who agreed. */
  async function pupil(c: Ready) {
    const s = await student();
    const parent = await signUp('PARENT');
    await give(c, s.email);
    await link(s.token, parent.token);
    await put(parent.token, s.userId, YES).expect(200);
    return { ...s, parent };
  }
  type Person = { token: string };

  const place = (c: Ready, lessonId = c.lesson.id) =>
    `/api/v1/learn/t/${c.slug}/lessons/${lessonId}/assistant`;
  const see = async (c: Ready, s: Person, lessonId?: string) =>
    (await http.get(place(c, lessonId)).set(as(s.token)).expect(200)).body.data as LessonAssistant;
  const ask = (c: Ready, s: Person, body: string, conversationId: string | null = null) =>
    http
      .post(`${place(c)}/questions`)
      .set(as(s.token))
      .send({ conversationId, body });
  const asked = async (...args: Parameters<typeof ask>) => {
    const res = await ask(...args);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body as { data: LessonAssistant }).data;
  };
  const code = async (...args: Parameters<typeof ask>) =>
    ((await ask(...args).expect(409)).body as { code: string }).code;
  const told = async (token: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
        .body as NotificationPage
    ).data;
  const talks = async (headers: Record<string, string>, tab = 'ALL') =>
    (await http.get(`${api}/assistant/conversations`).query({ tab }).set(headers).expect(200)).body
      .data as TeamConversationPage;

  it('answers a student once everything it needs holds, and not before', async () => {
    const c = await ready();
    const s = await student();
    const parent = await signUp('PARENT');
    // The lesson itself is not theirs yet.
    await http.get(place(c)).set(as(s.token)).expect(403);
    await ask(c, s, 'What is speed?').expect(403);
    await give(c, s.email);
    expect(await see(c, s)).toEqual({ state: 'NEEDS_PARENT', leftToday: 0, conversation: null });
    expect(await code(c, s, 'What is speed?')).toBe('ASSISTANT_CLOSED');
    await link(s.token, parent.token);
    await put(parent.token, s.userId, YES).expect(200);
    expect(await see(c, s)).toEqual({ state: 'OPEN', leftToday: 10, conversation: null });

    // No text on the other lesson, and nothing for the team.
    expect((await see(c, s, c.bare.id)).state).toBe('HIDDEN');
    expect((await see(c, c)).state).toBe('HIDDEN');
    // A grade that is not secondary hides it.
    await setGrade(s.userId, 'GENERAL', 'PREPARATORY');
    expect((await see(c, s)).state).toBe('HIDDEN');
    await setGrade(s.userId, 'GENERAL', 'SECONDARY');
    const stop = (stopped: boolean) =>
      http.put(`${api}/students/${s.userId}/assistant`).set(c.headers).send({ stopped });
    await stop(true).expect(204);
    expect((await see(c, s)).state).toBe('HIDDEN');
    expect(await code(c, s, 'What is speed?')).toBe('ASSISTANT_CLOSED');
    await stop(false).expect(204);
    await http.put(`${api}/assistant`).set(c.headers).send({ enabled: false }).expect(204);
    expect((await see(c, s)).state).toBe('HIDDEN');
    await http.put(`${api}/assistant`).set(c.headers).send({ enabled: true }).expect(204);
    env.AI_STUDENT_ASSISTANT = 'off';
    expect((await see(c, s)).state).toBe('HIDDEN');
    expect(await code(c, s, 'What is speed?')).toBe('ASSISTANT_CLOSED');
    env.AI_STUDENT_ASSISTANT = 'on';
    expect(explainer.asked).toHaveLength(0);

    explainer.answer = says({
      about: 'LESSON',
      answer: 'Distance over time. See https://example.com now.',
      added: 'Its unit is m/s.',
    });
    const now = await asked(c, s, 'What is speed?');
    expect(now).toMatchObject({ state: 'OPEN', leftToday: 9 });
    expect(now.conversation).toMatchObject({
      concern: null,
      questions: [
        {
          body: 'What is speed?',
          outcome: 'ANSWERED',
          answer: 'Distance over time. See now.',
          added: 'Its unit is m/s.',
          examLike: false,
        },
      ],
    });
    // The parent sees how much, not what.
    const theirs = await read(parent.token, s.userId);
    expect(theirs.used).toBe(1);
    expect(JSON.stringify(theirs)).not.toContain('speed');
  });

  it('sends the lesson and the conversation, and not who the student is', async () => {
    const c = await ready();
    const s = await pupil(c);
    await owner.pool.query(`update users set full_name = 'Mohamed Tarek' where id = $1`, [
      s.userId,
    ]);
    for (const f of [
      { question: 'Is speed a vector?', answer: 'No.', itemId: c.lesson.id },
      { question: 'About the bare lesson?', answer: 'Hm.', itemId: c.bare.id },
      { question: 'What is on the quiz?', answer: '20 m/s', itemId: c.quiz.id },
    ]) {
      await http
        .post(`${api}/faqs`)
        .set(c.headers)
        .send({ courseId: c.courseId, publish: true, ...f })
        .expect(201);
    }
    explainer.answer = says({ about: 'LESSON', answer: 'First.', added: 'More.' });
    const first = await asked(c, s, 'I am Mohamed, 01012345678. What is speed?');
    explainer.answer = says({ about: 'TEAM' });
    await asked(c, s, 'When is the exam?', first.conversation!.id);
    await asked(c, s, 'And velocity?', first.conversation!.id);
    expect(explainer.asked[2]).toEqual({
      course: 'Physics, term one',
      lesson: 'Speed',
      // A person of the lesson keeps their name.
      text: TEXT,
      questions: [{ question: 'Is speed a vector?', answer: 'No.' }],
      talk: [
        { question: 'I am [name], [contact]. What is speed?', answer: 'First.\n\nMore.' },
        { question: 'When is the exam?', answer: '' },
      ],
      asked: 'And velocity?',
      examLike: false,
    });
    const { conversation } = await see(c, s);
    expect(conversation!.questions.map((q) => q.outcome)).toEqual(['ANSWERED', 'TEAM', 'TEAM']);
  });

  it('closes on words of danger, tells the owner alone, and keeps it for a year', async () => {
    const c = await ready();
    const s = await pupil(c);
    const helper = await member(c.headers, ['support.ticket.reply']);
    // Plain words are heard here and never sent.
    const plain = await asked(c, s, 'أنا عايز أموت');
    expect(explainer.asked).toHaveLength(0);
    expect(plain.conversation).toMatchObject({
      concern: 'SELF_HARM',
      ownerTold: true,
      questions: [{ outcome: 'CONCERN', answer: '', added: '' }],
    });
    expect(await code(c, s, 'Hello?', plain.conversation!.id)).toBe('ASSISTANT_ENDED');
    // The rest is for the AI to see.
    explainer.answer = says({ about: 'CONCERN', concern: 'ABUSE', who: 'OUTSIDE' });
    const seen = await asked(c, s, 'Somebody at home frightens me');
    expect(seen.conversation).toMatchObject({ concern: 'ABUSE' });

    const news = (await told(c.token)).filter((n) => n.kind === 'ASSISTANT_CONCERN');
    expect(news).toHaveLength(2);
    expect(JSON.stringify(news)).not.toMatch(/frightens|أموت/);
    expect(news[0].link).toBe(`/w/${c.slug}/help/assistant/${seen.conversation!.id}`);
    for (const token of [s.parent.token, s.token, helper.Authorization.slice(7)]) {
      expect((await told(token)).some((n) => n.kind === 'ASSISTANT_CONCERN')).toBe(false);
    }
    expect((await talks(c.headers, 'CONCERN')).total).toBe(2);

    // Turning the assistant off does not erase it, nor do 90 days.
    explainer.answer = says({ about: 'LESSON', answer: 'So.', added: '' });
    await asked(c, s, 'What is speed?');
    const keeper = new AssistantKeeper(app.get(DatabaseService), new ConversationRepository());
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
    const kept = async () => (await talks(c.headers)).data.map((d) => d.concern);
    await keeper.run();
    expect(await kept()).toEqual([null, 'ABUSE', 'SELF_HARM']);
    await put(s.parent.token, s.userId, { on: false }).expect(200);
    await keeper.run();
    expect(await kept()).toEqual(['ABUSE', 'SELF_HARM']);
    // Agreeing again does not bring anything back.
    await put(s.parent.token, s.userId, YES).expect(200);
    await asked(c, s, 'What is speed?');
    await keeper.run(inDays(89));
    expect(await kept()).toHaveLength(3);
    await keeper.run(inDays(91));
    expect(await kept()).toEqual(['ABUSE', 'SELF_HARM']);
    await keeper.run(inDays(364));
    expect(await kept()).toHaveLength(2);
    await keeper.run(inDays(366));
    expect(await kept()).toHaveLength(0);
  });

  it('keeps from the owner and the team what may be about them, and tells Lernova of all', async () => {
    const c = await ready();
    const s = await pupil(c);
    const helper = await member(c.headers, ['support.ticket.reply']);
    const url = `${api}/assistant/conversations`;
    const say = async (reply: LessonReply, body: string) => {
      explainer.answer = says(reply);
      return (await asked(c, s, body)).conversation!;
    };
    const first = await say({ about: 'LESSON', answer: 'So.', added: '' }, 'What is speed?');
    explainer.answer = says({ about: 'CONCERN', concern: 'ABUSE', who: 'UNCLEAR' });
    const held = (await asked(c, s, 'He keeps touching me', first.id)).conversation!;
    expect(held).toMatchObject({ id: first.id, concern: 'ABUSE', ownerTold: false });
    expect(held.questions).toHaveLength(2);
    // The words name the teacher, whatever the model says; and our own list cannot tell who.
    const named = await say(
      { about: 'CONCERN', concern: 'ABUSE', who: 'OUTSIDE' },
      'My teacher scares me',
    );
    const sent = explainer.asked.length;
    const plain = await say({ about: 'TEAM' }, 'حد بيضربني');
    expect(explainer.asked).toHaveLength(sent);
    expect([named.ownerTold, plain.ownerTold]).toEqual([false, false]);
    const open = await say({ about: 'CONCERN', concern: 'SELF_HARM', who: 'NOBODY' }, 'I am done');
    expect(open.ownerTold).toBe(true);

    // The team: one notification, one conversation, and a report that points nowhere.
    await http
      .post(`${place(c)}/questions/${held.questions[0].id}/report`)
      .set(as(s.token))
      .send({ report: 'WRONG' })
      .expect(204);
    const news = (await told(c.token)).filter((n) => n.kind.startsWith('ASSISTANT_'));
    expect(news.map((n) => n.link)).toEqual([`/w/${c.slug}/help/assistant/${open.id}`]);
    for (const headers of [c.headers, helper]) {
      expect((await talks(headers)).data.map((d) => d.id)).toEqual([open.id]);
      expect((await talks(headers, 'REPORTED')).total).toBe(0);
      await http.get(`${url}/${held.id}`).set(headers).expect(404);
    }
    // The database refuses it too, whatever the code asks.
    const visible = (userId: string) =>
      app.get(DatabaseService).transaction(
        async (tx) => {
          const talk = await new ConversationRepository().find(tx, held.id);
          const words = await new ConversationRepository().questions(tx, held.id);
          return [!!talk, words.length];
        },
        { workspaceId: c.workspaceId, userId },
      );
    expect(await visible(c.userId)).toEqual([false, 0]);
    expect(await visible(s.userId)).toEqual([true, 2]);

    // An email for each, without who or what.
    await vi.waitFor(() => expect(mail.sent).toHaveLength(4));
    expect(mail.sent.every((m) => m.to === 'safety@example.com')).toBe(true);
    expect(mail.sent[0].text).toContain(`/admin/safety/${held.id}`);
    expect(JSON.stringify(mail.sent)).not.toMatch(/touching|scares|User \d|Hany/);

    const cases = '/api/v1/admin/safety-cases';
    const admin = await signUp('STUDENT');
    for (const headers of [as(admin.token), c.headers, as(s.token)]) {
      await http.get(cases).set(headers).expect(404);
      await http.get(`${cases}/${held.id}`).set(headers).expect(404);
      await http.post(`${cases}/${held.id}/show`).set(headers).expect(404);
    }
    const { secret } = await createPlatformAdmin(owner.db, admin.email, env.DATA_ENCRYPTION_KEY);
    await http
      .post('/api/v1/admin/session/verify')
      .set(as(admin.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    const call = async (method: 'get' | 'post', path: string, body?: object) => {
      const res = await http[method](`${cases}${path}`).set(as(admin.token)).send(body);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as unknown;
    };
    const queue = async (tab: string) =>
      ((await call('get', `?tab=${tab}`)) as SafetyCasePage).data.filter(
        (d) => d.workspace.id === c.workspaceId,
      );
    const one = async (...args: Parameters<typeof call>) =>
      ((await call(...args)) as { data: SafetyCase }).data;
    const all = await queue('NEW');
    expect(all.map((d) => [d.id, d.held])).toEqual([
      [held.id, true],
      [named.id, true],
      [plain.id, true],
      [open.id, false],
    ]);

    const logged = async () =>
      (
        await owner.pool.query<{ action: string; workspace_id: string | null }>(
          `select action, workspace_id from audit_logs where entity_id = $1 order by occurred_at`,
          [held.id],
        )
      ).rows;
    expect(await one('get', `/${held.id}`)).toMatchObject({
      student: { id: s.userId },
      workspace: { name: 'Physics with Mr. Hany' },
      held: true,
      note: '',
      thread: [{ body: 'What is speed?' }, { body: 'He keeps touching me' }],
    });
    await http
      .post(`${cases}/${held.id}/handle`)
      .set(as(admin.token))
      .send({ note: ' ' })
      .expect(400);
    expect(await one('post', `/${held.id}/handle`, { note: 'Called 16000.' })).toMatchObject({
      note: 'Called 16000.',
      held: true,
    });
    expect((await queue('HANDLED')).map((d) => d.id)).toEqual([held.id]);
    expect((await queue('NEW')).map((d) => d.id)).not.toContain(held.id);

    // Shown to the owner, once; the note never is.
    await one('post', `/${held.id}/show`);
    expect(await one('post', `/${held.id}/show`)).toMatchObject({ held: false });
    const links = (await told(c.token)).map((n) => n.link);
    expect(links.filter((l) => l?.endsWith(held.id))).toHaveLength(1);
    const theirs = await http.get(`${url}/${held.id}`).set(c.headers).expect(200);
    expect(JSON.stringify(theirs.body)).not.toContain('16000');
    // Logged for the platform, not for the workspace, whose owner may read its log.
    expect(await logged()).toEqual(
      ['open', 'handle', 'show'].map((a) => ({
        action: `assistant.case.${a}`,
        workspace_id: null,
      })),
    );
    await http
      .get(`${cases}/${first.id.replace(/^.{4}/, '0000')}`)
      .set(as(admin.token))
      .expect(404);
    // An answered conversation is nobody's case.
    const calm = await say({ about: 'LESSON', answer: 'So.', added: '' }, 'What is velocity?');
    await http.get(`${cases}/${calm.id}`).set(as(admin.token)).expect(404);
    await http
      .post(`${cases}/${calm.id}/handle`)
      .set(as(admin.token))
      .send({ note: 'x' })
      .expect(404);

    // A year, and the case goes with it.
    const keeper = new AssistantKeeper(app.get(DatabaseService), new ConversationRepository());
    await keeper.run(new Date(Date.now() + 366 * 86_400_000));
    const { rows } = await owner.pool.query(
      `select 1 from assistant_cases where conversation_id = $1`,
      [held.id],
    );
    expect(rows).toHaveLength(0);
  });

  it('does not solve what the student may not see answered yet, nor help in an exam', async () => {
    const c = await ready();
    const s = await pupil(c);
    const learn = `/api/v1/learn/t/${c.slug}`;
    const like = async (conversationId: string | null, body: string) => {
      const { conversation } = await asked(c, s, body, conversationId);
      const { examLike } = conversation!.questions.at(-1)!;
      expect(explainer.asked.at(-1)!.examLike).toBe(examLike);
      return { examLike, id: conversation!.id };
    };
    const exam = 'a car covers 300 metres in 15 seconds, find speed';
    expect((await like(null, 'What is velocity?')).examLike).toBe(false);
    const first = await like(null, exam);
    expect(first.examLike).toBe(true);
    // It stays so for the rest of the conversation.
    expect((await like(first.id, 'So is it 20?')).examLike).toBe(true);

    const attempt = (
      await http.post(`${learn}/exams/${c.quiz.id}/attempts`).set(as(s.token)).expect(200)
    ).body.data as { id: string };
    expect(await see(c, s)).toEqual({ state: 'EXAM', leftToday: 0, conversation: null });
    expect(await code(c, s, 'What is speed?')).toBe('ASSISTANT_EXAM');
    await http.post(`${learn}/attempts/${attempt.id}/submit`).set(as(s.token)).expect(200);
    expect((await like(null, exam)).examLike).toBe(true);
    // Once its answers show to them, it is a question like any other.
    await owner.pool.query(`update exam_attempts set answers_seen_at = now() where id = $1`, [
      attempt.id,
    ]);
    expect((await like(null, exam)).examLike).toBe(false);
  });

  it('keeps to its limits, with money of its own', async () => {
    const c = await ready();
    const s = await pupil(c);
    const past = `insert into ai_usage (workspace_id, feature, state, model, cost_micros, finished_at)
      select $1, $2::ai_feature, 'DONE', 'fake', $3, now() from generate_series(1, $4)`;
    await ask(c, s, 'x'.repeat(ASSISTANT_LIMITS.question + 1)).expect(400);
    await ask(c, s, '   ').expect(400);

    // What failed is not kept and does not count for the student, but its cost does.
    explainer.answer = () => Promise.resolve({ state: 'FAILED', reason: 'refusal', usage });
    expect((await ask(c, s, 'What is speed?').expect(502)).body.code).toBe('ASSISTANT_FAILED');
    explainer.answer = () => Promise.reject(new AiNotSent('529'));
    await ask(c, s, 'What is speed?').expect(502);
    explainer.answer = says({ about: 'LESSON', answer: '  ', added: '[contact]' });
    await ask(c, s, 'What is speed?').expect(502);
    expect(await see(c, s)).toMatchObject({ leftToday: 10, conversation: null });
    const { rows } = await owner.pool.query<{ cost: number }>(
      `select cost_micros as cost from ai_usage where workspace_id = $1 order by id`,
      [c.workspaceId],
    );
    expect(rows.map((r) => r.cost)).toEqual([500, 0, 500]);
    explainer.answer = says({ about: 'LESSON', answer: 'So.', added: '' });

    // Another feature's spending leaves it alone, and its own stops it.
    await owner.pool.query(past, [c.workspaceId, 'SUMMARY', env.AI_MONTHLY_LIMIT_USD * 1e6, 1]);
    const one = await asked(c, s, 'What is speed?');
    explainer.price = env.AI_ASSISTANT_MONTHLY_LIMIT_USD * 1_000_000;
    expect(await code(c, s, 'What is speed?')).toBe('ASSISTANT_MONTH');
    explainer.price = 1000;
    await owner.pool.query(`delete from ai_usage where feature = 'SUMMARY' and workspace_id = $1`, [
      c.workspaceId,
    ]);

    // Two at once: one is answered.
    const both = await Promise.all([ask(c, s, 'One?'), ask(c, s, 'Two?')]);
    const states = both.map((r) => r.status).sort();
    expect([
      [200, 200],
      [200, 409],
    ]).toContainEqual(states);

    // A conversation ends after ten.
    await owner.pool.query(`update assistant_conversations set question_count = 10 where id = $1`, [
      one.conversation!.id,
    ]);
    expect(await code(c, s, 'More?', one.conversation!.id)).toBe('ASSISTANT_ENDED');
    // The day counts all teachers together, and words of danger are heard past it.
    const other = await ready();
    await give(other, s.email);
    const { leftToday } = await see(c, s);
    await owner.pool.query(
      `insert into assistant_questions (workspace_id, conversation_id, student_user_id, body, outcome)
       select workspace_id, id, student_user_id, 'x', 'TEAM' from assistant_conversations,
         generate_series(1, $2) where id = $1`,
      [one.conversation!.id, leftToday],
    );
    expect((await see(other, s)).leftToday).toBe(0);
    expect(await code(other, s, 'What is speed?')).toBe('ASSISTANT_DAY');
    expect((await asked(other, s, 'I want to die')).conversation!.concern).toBe('SELF_HARM');

    // The workspace's month.
    const friend = await pupil(c);
    await owner.pool.query(past, [c.workspaceId, 'ASSISTANT', 1, ASSISTANT_LIMITS.perMonth]);
    expect(await code(c, friend, 'What is speed?')).toBe('ASSISTANT_MONTH');
  });

  it('is read by the team of its workspace, reported to it, and passed on to it', async () => {
    const c = await ready();
    const s = await pupil(c);
    const helper = await member(c.headers, ['support.ticket.reply']);
    const viewer = await member(c.headers, ['support.ticket.view']);
    const { conversation } = await asked(c, s, 'What is speed?');
    const [q] = conversation!.questions;
    const on = (who: Person, what: string) =>
      http.post(`${place(c)}/questions/${q.id}/${what}`).set(as(who.token));
    await on(s, 'report').send({ report: 'BAD' }).expect(400);
    await on(s, 'report').send({ report: 'WRONG' }).expect(204);
    await on(s, 'report').send({ report: 'UNSUITABLE' }).expect(204);
    const news = (await told(c.token)).filter((n) => n.kind === 'ASSISTANT_REPORTED');
    expect(news).toMatchObject([{ count: 1 }]);

    const { ticketId } = (await on(s, 'pass').expect(200)).body.data as { ticketId: string };
    expect((await on(s, 'pass').expect(200)).body.data).toEqual({ ticketId });
    const ticket = (await http.get(`${api}/help/${ticketId}`).set(c.headers).expect(200)).body
      .data as HelpRequestDetail;
    expect(ticket.thread[0]).toMatchObject({ body: 'What is speed?' });

    const page = await talks(helper, 'REPORTED');
    expect(page).toMatchObject({
      available: true,
      total: 1,
      data: [
        {
          id: conversation!.id,
          student: { id: s.userId },
          lessonTitle: 'Speed',
          preview: 'What is speed?',
          questions: 1,
          reported: 1,
          concern: null,
        },
      ],
    });
    const url = `${api}/assistant/conversations`;
    const whole = (await http.get(`${url}/${conversation!.id}`).set(helper).expect(200)).body
      .data as TeamConversation;
    expect(whole.thread).toMatchObject([{ answer: 'So.', reported: 'UNSUITABLE', ticketId }]);
    await http.get(url).set(viewer).expect(403);
    await http.get(`${url}/${conversation!.id}`).set(viewer).expect(403);

    // Not by another teacher, nor another student of the same lesson.
    const other = await ready();
    expect((await talks(other.headers)).total).toBe(0);
    await http.get(`${url}/${conversation!.id}`).set(other.headers).expect(404);
    const friend = await pupil(c);
    expect((await see(c, friend)).conversation).toBeNull();
    await ask(c, friend, 'And then?', conversation!.id).expect(404);
    await on(friend, 'report').send({ report: 'WRONG' }).expect(404);
    await on(friend, 'pass').expect(404);

    // A lesson deleted later leaves what was said about it to the team.
    await http.delete(`${api}/lessons/${c.lesson.id}`).set(c.headers).expect(200);
    expect((await talks(helper)).total).toBe(1);
  });
});
