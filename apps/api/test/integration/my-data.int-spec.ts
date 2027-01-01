import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { PasswordHasher } from '../../src/modules/identity/infrastructure/password-hasher.js';
import { TokenService } from '../../src/modules/identity/infrastructure/token.service.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { fillWorkspace, type FullWorkspace, type People } from './full-workspace.js';

const PASSWORD = 'kitab-el-fizya-2026';

/**
 * Tables that say something of a student and are left out of their file, and why. A new one fails
 * the test below until somebody decides.
 */
const LEFT_OUT: Record<string, string> = {
  student_notes: 'the team’s own notes',
  student_followups: 'the team’s own work',
  followup_contacts: 'the team’s own work',
  student_alerts: 'the team’s own work',
  student_summaries: 'drafted for the team, and deleted after 90 days',
  assistant_cases: 'Lernova’s notes on a case of safety',
  extra_attempts: 'a setting of an exam',
  installment_plans: 'its parts are among the payments',
  referral_codes: 'a code made at random',
  ticket_events: 'who on the team handled a request',
  week_messages: 'whether the parent’s weekly message was sent',
  assistant_stops: 'a setting of the teacher’s',
  parent_codes: 'a code that is gone within minutes',
  assistant_consents: 'the parent’s agreement',
};

/** "Download my data" (M12.5, D126): everything of one's own, and nothing else. */
describe('downloading my data', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  let full: FullWorkspace;
  let workspace: string;
  const people: People = { owner: '', assistant: '', student: '', parent: '' };

  const q = async (sql: string, args: unknown[] = []) =>
    (await owner.pool.query<Record<string, string>>(sql, args)).rows;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    const hash = await app.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    for (const who of Object.keys(people) as (keyof People)[]) {
      const [{ id }] = await q(
        `insert into users (full_name, email, password_hash, email_verified_at, status)
         values ($1, $2, $3, now(), 'ACTIVE') returning id`,
        [`The ${who} <b>`, `${who}.${randomUUID()}@example.com`, hash],
      );
      people[who] = id;
    }
    await q(`insert into student_profiles (user_id) values ($1)`, [people.student]);
    [{ id: workspace }] = await q(
      `insert into workspaces (type, name, slug, status, owner_user_id)
       values ('TEACHER', 'Physics & more', $1, 'ACTIVE', $2) returning id`,
      [`data-${randomUUID().slice(0, 8)}`, people.owner],
    );
    full = await fillWorkspace(owner.pool, workspace, people);
  }, 60_000);

  beforeEach(() => app.get(RedisService).client.flushall());

  afterAll(async () => {
    await app.close();
    await owner.pool.end();
  });

  async function headers(userId: string) {
    const { token } = await app
      .get(TokenService, { strict: false })
      .issueAccessToken({ userId, sessionId: randomUUID() });
    return { Authorization: `Bearer ${token}` };
  }
  const ask = async (who: keyof People, password = PASSWORD) =>
    http
      .post('/api/v1/me/data')
      .set(await headers(people[who]))
      .send({ password });
  async function fileOf(who: keyof People): Promise<string> {
    const res = await ask(who);
    expect(res.status).toBe(201);
    const file = await http
      .get(res.body.data.url as string)
      .buffer()
      .expect(200);
    expect(file.headers['content-disposition']).toMatch(
      /^attachment; filename="lernova-data-[\d-]+\.html"$/,
    );
    expect(file.headers['cache-control']).toContain('no-store');
    return file.text;
  }

  it('has the student’s courses, marks, payments, messages and questions', async () => {
    const html = await fileOf('student');
    for (const mine of [
      'The student &#60;b&#62;',
      'Physics &#38; more',
      'Mechanics',
      'The revision book',
      'REF000001',
      '300',
      'Why is it 20?',
      'What is speed?',
      'Distance over time.',
      'Good',
    ]) {
      expect(html, mine).toContain(mine);
    }
    expect(html).not.toContain('<b>');
  });

  it('leaves out the team’s notes, other people, and marks that are not out', async () => {
    await q(
      `insert into ticket_messages
         (workspace_id, ticket_id, student_user_id, author_user_id, from_team, internal, body)
       select workspace_id, id, student_user_id, $2, true, true, 'Between us only'
       from tickets where workspace_id = $1 limit 1`,
      [workspace, people.owner],
    );
    await q(`insert into student_guardians (student_user_id, guardian_user_id) values ($1, $2)`, [
      people.student,
      people.parent,
    ]);
    await q(
      `update assignments set type = 'QUESTIONS', due_at = now() + interval '1 day'
       where lesson_id = $1`,
      [full.assignment],
    );
    await q(`insert into exams (lesson_id, workspace_id) values ($1, $2)`, [
      full.assignment,
      workspace,
    ]);
    await q(
      `insert into exam_attempts
         (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now(), 7, 91)`,
      [workspace, full.assignment, people.student],
    );
    const html = await fileOf('student');
    for (const other of ['Between us only', 'Shy', 'The owner', 'The parent', 'The assistant']) {
      expect(html, other).not.toContain(other);
    }
    expect(html).not.toContain('7 / 91');
    expect(html).toContain('يتابعك ولي أمر');

    const parent = await fileOf('parent');
    expect(parent).toContain('تتابع طالبًا');
    for (const childs of ['The student', 'REF000001', 'Why is it 20?', 'Mechanics']) {
      expect(parent, childs).not.toContain(childs);
    }
  });

  it('needs the password, once a day, and the link stops', async () => {
    const wrong = await ask('assistant', 'not-the-password');
    expect(wrong.status).toBe(400);
    expect(wrong.body.errors).toEqual([{ field: 'password', code: 'WRONG_PASSWORD' }]);
    // A wrong password does not use up the day.
    const first = await ask('assistant');
    expect(first.status).toBe(201);
    const again = await ask('assistant');
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('ACCOUNT_DATA_ONCE_A_DAY');

    const url = first.body.data.url as string;
    for (let i = 0; i < 5; i++) await http.get(url).expect(200);
    await http.get(url).expect(429);
    await http.get('/api/v1/me/data/guessed').expect(404);
    await http.post('/api/v1/me/data').send({ password: PASSWORD }).expect(401);
    const [{ count }] = await q(
      `select count(*) from audit_logs where action = 'user.download' and actor_user_id = $1`,
      [people.assistant],
    );
    expect(Number(count)).toBe(1);
  });

  it('forgets no table that holds something of a student', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile(
        new URL('../../src/modules/my-data/infrastructure/my-data.repository.ts', import.meta.url),
        'utf8',
      ),
    );
    const tables = await q(
      `select c.table_name as name from information_schema.columns c
       join information_schema.tables t using (table_schema, table_name)
       where c.table_schema = 'public' and c.column_name = 'student_user_id'
         and t.table_type = 'BASE TABLE'`,
    );
    const camel = (name: string) => name.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
    const forgotten = tables
      .map(({ name }) => name)
      .filter(
        (name) =>
          !LEFT_OUT[name] && !new RegExp(`(from|innerJoin)\\(\\s*${camel(name)}\\b`).test(source),
      );
    expect(forgotten).toEqual([]);
  });
});
