import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { BankPage, DraftedQuestions, QuestionDrafts } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AiNotSent } from '../../src/modules/ai/application/ai-cost.js';
import { QuestionDraftKeeper } from '../../src/modules/assessment/application/question-draft-keeper.js';
import {
  QUESTION_WRITER,
  type QuestionBrief,
  type QuestionsOutcome,
  type QuestionWriter,
} from '../../src/modules/assessment/application/question-writer.port.js';
import type { RawQuestion } from '../../src/modules/assessment/domain/question-drafts.js';
import { QuestionDraftRepository } from '../../src/modules/assessment/infrastructure/question-draft.repository.js';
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

// Questions drafted with AI for the bank (M10.3a, D121). The AI is a stand-in here; nothing leaves
// the test.

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const usage = { inputTokens: 1000, outputTokens: 100, costMicros: 6000 };
const single = (body: string): RawQuestion => ({
  body,
  options: ['Newton', 'Joule', 'Watt'].map((o, i) => ({ body: o, isCorrect: i === 0 })),
  answer: null,
  explanation: 'Force is measured in newtons.',
});

/** The AI as the test wants it: what it was sent, and what it answers. */
class FakeWriter implements QuestionWriter {
  readonly model = 'fake';
  readonly briefs: QuestionBrief[] = [];
  price = 100_000;
  answer: (brief: QuestionBrief) => Promise<QuestionsOutcome> = writes();
  ceiling() {
    return this.price;
  }
  write(brief: QuestionBrief) {
    this.briefs.push(brief);
    return this.answer(brief);
  }
}

let made = 0;
/** As many new questions as asked for. */
const writes = () => (brief: QuestionBrief) =>
  Promise.resolve({
    state: 'DONE' as const,
    questions: Array.from({ length: brief.count }, () => single(`Question ${++made}?`)),
    usage,
  });

let counter = 0;
const next = () => ++counter;
const PASSWORD = 'kitab-el-fizya-2026';
const device = (n: number) => ({
  id: `drafts-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('assessment: questions drafted with AI', () => {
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
      .overrideProvider(QUESTION_WRITER)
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
    writer.answer = writes();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.drafts@example.com`;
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
    const slug = `drafts-teacher-${next()}`;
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
  const drafts = `${api}/question-drafts`;
  type Headers = Record<string, string>;

  const ask = (headers: Headers, over: Record<string, unknown> = {}) =>
    http
      .post(drafts)
      .set(headers)
      .send({
        gradeLevelId,
        subjectId,
        topic: 'Forces',
        difficulty: 'EASY',
        kind: 'SINGLE',
        count: 2,
        points: 3,
        language: 'en',
        ...over,
      });
  const waiting = async (headers: Headers) =>
    (await http.get(drafts).set(headers).expect(200)).body.data as QuestionDrafts;
  const bank = async (headers: Headers) =>
    (await http.get(`${api}/questions`).set(headers).expect(200)).body.data as BankPage;
  const turn = (headers: Headers, enabled: boolean) =>
    http.put(`${drafts}/switch`).set(headers).send({ enabled });
  const asQuestion = (d: QuestionDrafts['items'][number], over: Record<string, unknown> = {}) => ({
    kind: d.kind,
    body: d.body,
    points: d.points,
    explanation: d.explanation,
    options: d.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect })),
    answer: d.answer,
    gradeLevelId: d.gradeLevelId,
    subjectId: d.subjectId,
    topic: d.topic,
    difficulty: d.difficulty,
    ...over,
  });

  /** A teacher who turned drafts on. */
  async function ready() {
    const teacher = await teacherWorkspace();
    await turn(teacher.headers, true).expect(204);
    return teacher;
  }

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

  it('keeps drafts out of the bank until each is accepted', async () => {
    const { headers } = await ready();
    const done = (await ask(headers).expect(200)).body.data as DraftedQuestions;
    expect(done).toMatchObject({ made: 2, ai: { available: true, enabled: true, left: 29 } });
    expect(done.items).toHaveLength(2);
    expect(done.items[0]).toMatchObject({
      kind: 'SINGLE',
      points: 3,
      topic: 'Forces',
      difficulty: 'EASY',
      explanation: 'Force is measured in newtons.',
      imageUrl: null,
    });
    expect((await bank(headers)).total).toBe(0);

    const [first, second] = done.items;
    const accept = (body: Record<string, unknown>) =>
      http.post(`${drafts}/${first.id}/accept`).set(headers).send(body);
    // The bank's own rules hold, and the draft stays.
    await accept(asQuestion(first, { options: [] })).expect(400);
    await accept(asQuestion(first, { gradeLevelId: first.id })).expect(400);
    expect((await waiting(headers)).items).toHaveLength(2);
    const kept = (await accept(asQuestion(first, { body: 'My wording?' })).expect(201)).body.data;
    expect(kept).toMatchObject({ body: 'My wording?', fromAi: true, usedIn: 0 });
    expect((await accept(asQuestion(first)).expect(404)).body.code).toBe(
      'QUESTION_DRAFT_NOT_FOUND',
    );

    await http.delete(`${drafts}/${second.id}`).set(headers).expect(204);
    await http.delete(`${drafts}/${second.id}`).set(headers).expect(404);
    expect((await waiting(headers)).items).toEqual([]);
    // One written by hand is not marked.
    await http.post(`${api}/questions`).set(headers).send(asQuestion(second)).expect(201);
    expect((await bank(headers)).items.map((q) => q.fromAi)).toEqual([false, true]);
  });

  it('sends what was asked and the questions already there, and nothing about people', async () => {
    const { headers } = await ready();
    const [one] = ((await ask(headers, { count: 1 }).expect(200)).body.data as DraftedQuestions)
      .items;
    await http.post(`${drafts}/${one.id}/accept`).set(headers).send(asQuestion(one)).expect(201);
    const [two] = ((await ask(headers, { count: 1 }).expect(200)).body.data as DraftedQuestions)
      .items;
    // The same words again are dropped, though the AI was told.
    writer.answer = () =>
      Promise.resolve({
        state: 'DONE',
        questions: [single(one.body), single(two.body), single('Something new?')],
        usage,
      });
    const last = (await ask(headers, { count: 3, text: 'F = m × a' }).expect(200)).body
      .data as DraftedQuestions;
    expect(last.made).toBe(1);
    const brief = writer.briefs[2];
    expect(brief).toMatchObject({
      topic: 'Forces',
      text: 'F = m × a',
      count: 3,
      known: [two.body, one.body],
    });
    expect(brief.subject).toContain('Physics');
    expect(JSON.stringify(brief)).not.toMatch(/Hany|example\.com/);

    // Another topic has its own list.
    writer.answer = writes();
    await ask(headers, { topic: 'Waves' }).expect(200);
    expect(writer.briefs[3].known).toEqual([]);
    // A topic or a text is needed, and no more than ten.
    await ask(headers, { topic: ' ' }).expect(400);
    await ask(headers, { count: 11 }).expect(400);
    await ask(headers, { subjectId: gradeLevelId }).expect(400);
    expect(writer.briefs).toHaveLength(4);
  });

  it('is off until the owner turns it on, and each member has their own drafts', async () => {
    const teacher = await teacherWorkspace();
    const helper = await member(teacher.workspaceId, ['assessment.question.manage']);
    const other = await member(teacher.workspaceId, ['students.view']);
    await http.get(drafts).set(other).expect(403);
    expect((await waiting(helper)).ai).toEqual({ available: true, enabled: false, left: 30 });
    expect((await ask(helper)).body.code).toBe('AI_UNAVAILABLE');
    await turn(helper, true).expect(403);
    await turn(teacher.headers, true).expect(204);

    const theirs = (await ask(helper).expect(200)).body.data as DraftedQuestions;
    expect((await waiting(teacher.headers)).items).toEqual([]);
    const [draft] = theirs.items;
    await http.delete(`${drafts}/${draft.id}`).set(teacher.headers).expect(404);
    const stranger = await ready();
    await http
      .post(`${drafts}/${draft.id}/accept`)
      .set(stranger.headers)
      .send(asQuestion(draft))
      .expect(404);

    await turn(teacher.headers, false).expect(204);
    expect((await ask(helper)).body.code).toBe('AI_UNAVAILABLE');
    // Those already written can still be read and accepted.
    await http.post(`${drafts}/${draft.id}/accept`).set(helper).send(asQuestion(draft)).expect(201);
    const { rows } = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where workspace_id = $1 and action like 'assessment.drafts.%' order by id`,
      [teacher.workspaceId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'assessment.drafts.ai_on',
      'assessment.drafts.ai_off',
    ]);
  });

  it('keeps nothing from a failed request but its cost', async () => {
    const { headers, workspaceId } = await ready();
    const answers: [() => Promise<QuestionsOutcome>, string, number][] = [
      [
        () =>
          Promise.resolve({ state: 'DONE', questions: [{ ...single('?'), options: [] }], usage }),
        'none_usable',
        6000,
      ],
      [() => Promise.resolve({ state: 'FAILED', reason: 'max_tokens', usage }), 'max_tokens', 6000],
      [() => Promise.reject(new AiNotSent('429 RateLimitError')), '429 RateLimitError', 0],
      [() => Promise.reject(new Error('socket hang up')), 'Error', 100_000],
    ];
    for (const [answer, error, cost] of answers) {
      writer.answer = answer;
      expect((await ask(headers).expect(502)).body.code).toBe('QUESTION_DRAFTS_FAILED');
      const { rows } = await owner.pool.query(
        `select state, error, cost_micros from ai_usage where workspace_id = $1 order by created_at desc limit 1`,
        [workspaceId],
      );
      expect(rows[0]).toEqual({ state: 'FAILED', error, cost_micros: cost });
    }
    // The one that cost nothing does not count.
    expect(await waiting(headers)).toMatchObject({ items: [], ai: { left: 27 } });
  });

  it('keeps to the limits: one at a time, drafts to read, the month, the platform', async () => {
    const { headers, workspaceId } = await ready();
    let go: () => void = () => undefined;
    const now = writes();
    writer.answer = (brief) => new Promise((ok) => (go = () => void now(brief).then(ok)));
    const first = ask(headers, { count: 10 }).then((r) => r);
    while (writer.briefs.length === 0) await new Promise((r) => setTimeout(r, 20));
    expect((await ask(headers)).body.code).toBe('QUESTION_DRAFTS_RUNNING');
    go();
    expect((await first).status).toBe(200);

    writer.answer = now;
    for (let i = 0; i < 3; i++) await ask(headers, { count: 10 }).expect(200);
    expect((await ask(headers, { count: 1 })).body.code).toBe('QUESTION_DRAFTS_WAITING');
    const { items } = await waiting(headers);
    expect(items).toHaveLength(40);
    await http.delete(`${drafts}/${items[0].id}`).set(headers).expect(204);

    writer.price = app.get<Env>(ENV, { strict: false }).AI_MONTHLY_LIMIT_USD * 1_000_000;
    expect((await ask(headers, { count: 1 })).body.code).toBe('AI_LIMIT');
    writer.price = 100;
    await owner.pool.query(
      `insert into ai_usage (workspace_id, feature, state, model, cost_micros, finished_at)
       select $1, 'QUESTIONS', 'DONE', 'fake', 1, now() from generate_series(1, 26)`,
      [workspaceId],
    );
    expect((await ask(headers, { count: 1 })).body.code).toBe('QUESTION_DRAFTS_LIMIT');
    expect(writer.briefs).toHaveLength(4);
  });

  it('deletes drafts after seven days', async () => {
    const { headers } = await ready();
    await ask(headers).expect(200);
    const keeper = new QuestionDraftKeeper(
      app.get(DatabaseService),
      app.get(QuestionDraftRepository, { strict: false }),
    );
    await keeper.run(new Date(Date.now() + 6.9 * 86_400_000));
    expect((await waiting(headers)).items).toHaveLength(2);
    await keeper.run(new Date(Date.now() + 7.1 * 86_400_000));
    expect((await waiting(headers)).items).toEqual([]);
  });

  it('stops with the plan, like adding by hand', async () => {
    const { headers, workspaceId } = await ready();
    await owner.pool.query(
      `update workspace_subscriptions set starts_at = now() - interval '90 days', ends_at = now() - interval '60 days' where workspace_id = $1`,
      [workspaceId],
    );
    await app.get(RedisService).client.flushall();
    const res = await ask(headers);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(writer.briefs).toHaveLength(0);
    await http.get(drafts).set(headers).expect(200);
  });
});
