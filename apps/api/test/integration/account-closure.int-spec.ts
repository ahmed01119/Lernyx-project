import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ERASED_NAME } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { AccountKeeper } from '../../src/modules/identity/application/account-keeper.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { WorkerModule } from '../../src/worker/worker.module.js';
import { connect, type TestDatabase } from './database-helpers.js';

const PASSWORD = 'kitab-el-fizya-2026';
const DAY = 86_400_000;

/** Closing one's own account, coming back, and being erased (M11.2, D124). */
describe('closing an account', () => {
  let app: INestApplication<App>;
  let worker: INestApplication;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  const sent: OtpMessage[] = [];
  let n = 0;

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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => Promise.resolve(void sent.push(m)) })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    // Not started, so no job runs by itself: the keeper is called as the worker would.
    worker = (
      await Test.createTestingModule({ imports: [WorkerModule] }).compile()
    ).createNestApplication();
    owner = connect(inject('ownerDatabaseUrl'));
    await app.get(RedisService).client.flushall();
  });

  afterAll(async () => {
    await app.close();
    await worker.close();
    await owner.pool.end();
  });

  const q = async (sql: string, args: unknown[] = []) =>
    (await owner.pool.query<Record<string, unknown>>(sql, args)).rows;
  const device = (id: string) => ({
    id: id.padEnd(32, 'q'),
    platform: 'WEB',
    label: 'Closure test',
  });
  const code = (to: string) => sent.findLast((m) => m.destination === to)!.code;
  const verify = (challenge: { verificationId: string }, to: string, on: string) =>
    http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: challenge.verificationId, code: code(to), device: device(on) });

  async function signUp(accountType: 'STUDENT' | 'PARENT' | 'TEACHER', fullName: string) {
    const i = ++n;
    const email = `closing${i}@example.com`;
    const on = `closing-device-${i}`;
    const res = await http
      .post('/api/v1/auth/register')
      .send({
        fullName,
        identifier: email,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device: device(on),
      })
      .expect(201);
    const session = await verify(res.body.data.challenge, email, on).expect(200);
    return {
      id: session.body.data.user.id as string,
      email,
      on,
      cookies: session.headers['set-cookie'] as unknown as string[],
      headers: { Authorization: `Bearer ${session.body.data.accessToken}` },
    };
  }
  type Person = Awaited<ReturnType<typeof signUp>>;
  const close = (p: Person, password = PASSWORD) =>
    http.post('/api/v1/me/closure').set(p.headers).send({ password });
  const login = (p: Person, extra: object = {}, on = p.on) =>
    http
      .post('/api/v1/auth/login')
      .send({ identifier: p.email, password: PASSWORD, device: device(on), ...extra });
  const keeper = (at = Date.now()) =>
    worker.get(AccountKeeper, { strict: false }).run(new Date(at));

  it('asks for the password, signs out everywhere, and gives the account back on request', async () => {
    const p = await signUp('STUDENT', 'Student who returns');
    const wrong = await close(p, 'not-the-password').expect(400);
    expect(wrong.body.errors).toEqual([{ field: 'password', code: 'WRONG_PASSWORD' }]);

    const closed = await close(p).expect(200);
    const until = Date.parse(closed.body.data.erasedAfter);
    expect(Math.round((until - Date.now()) / DAY)).toBe(30);
    const csrf = /lernova_csrf=([^;]+)/.exec(p.cookies.join())![1];
    await http
      .post('/api/v1/auth/refresh')
      .set('Cookie', p.cookies.map((c) => c.split(';')[0]).join('; '))
      .set('x-csrf-token', csrf)
      .send({})
      .expect(401);

    // By habit: told, not let in. The wrong password learns nothing of it.
    const asked = await login(p).expect(403);
    expect(asked.body).toMatchObject({
      code: 'AUTH_ACCOUNT_CLOSED',
      erasedAfter: closed.body.data.erasedAfter,
    });
    await login(p, { password: 'not-the-password' }).expect(401);
    expect(await keeper()).toBe(0);

    const back = await login(p, { restore: true }).expect(200);
    expect(back.body.data.status).toBe('AUTHENTICATED');
    await login(p).expect(200);
    expect(await keeper(Date.now() + 40 * DAY)).toBe(0);
    const log = await q(
      `select action from audit_logs where entity_id = $1 and action in ('user.close','user.restore') order by occurred_at`,
      [p.id],
    );
    expect(log.map((r) => r.action)).toEqual(['user.close', 'user.restore']);
  });

  it('opens again from a new device only after the code', async () => {
    const p = await signUp('STUDENT', 'Student on a new device');
    await close(p).expect(200);
    const res = await login(p, { restore: true }, 'another-device').expect(200);
    expect(res.body.data.status).toBe('OTP_REQUIRED');
    const [still] = await q('select closed_at from users where id = $1', [p.id]);
    expect(still.closed_at).not.toBeNull();
    await verify(res.body.data.challenge, p.email, 'another-device').expect(200);
    const [open] = await q('select closed_at from users where id = $1', [p.id]);
    expect(open.closed_at).toBeNull();
  });

  it('does not let a code sent before closing open it again', async () => {
    const p = await signUp('STUDENT', 'Student with a code waiting');
    const res = await login(p, {}, 'a-second-device').expect(200);
    await close(p).expect(200);
    await verify(res.body.data.challenge, p.email, 'a-second-device').expect(422);
    const [row] = await q('select closed_at from users where id = $1', [p.id]);
    expect(row.closed_at).not.toBeNull();
  });

  it('refuses the owner of a workspace until the application is refused, and a Super Admin', async () => {
    const t = await signUp('TEACHER', 'Teacher of physics');
    const [w] = await q(
      `insert into workspaces (type, name, slug, owner_user_id, contact_phone, status)
       values ('TEACHER', 'Physics', 'closing-physics', $1, '+201000000001', 'ACTIVE') returning id`,
      [t.id],
    );
    for (const status of ['ACTIVE', 'SUSPENDED', 'PENDING_APPROVAL']) {
      await q('update workspaces set status = $2 where id = $1', [w.id, status]);
      expect((await close(t).expect(409)).body.code).toBe('ACCOUNT_OWNS_WORKSPACE');
    }
    await q(`update workspaces set status = 'REJECTED' where id = $1`, [w.id]);
    await close(t).expect(200);

    const a = await signUp('STUDENT', 'Admin of the platform');
    await q(`insert into platform_admins (user_id, totp_secret) values ($1, 'x')`, [a.id]);
    expect((await close(a).expect(409)).body.code).toBe('ACCOUNT_IS_ADMIN');
    await q('delete from platform_admins where user_id = $1', [a.id]);
  });

  it('erases every trace of who it was after 30 days, and keeps the rest', async () => {
    const name = 'Zeyad Unmistakable';
    const phone = '+201299887766';
    const p = await signUp('STUDENT', name);
    const parent = await signUp('PARENT', 'Parent of the erased');
    const t = await signUp('TEACHER', 'Teacher of the erased');
    await q('update users set phone = $2, phone_verified_at = now() where id = $1', [p.id, phone]);
    const [w] = await q(
      `insert into workspaces (type, name, slug, owner_user_id, status)
       values ('CENTER', 'A center', 'closing-center', $1, 'ACTIVE') returning id`,
      [t.id],
    );
    const at = [w.id, p.id];
    await q('insert into workspace_students (workspace_id, student_user_id) values ($1, $2)', at);
    await q('insert into workspace_members (workspace_id, user_id) values ($1, $2)', at);
    await q(
      `insert into workspace_invitations (workspace_id, email, invited_by_user_id, expires_at)
       values ($1, $2, $3, now() + interval '7 days')`,
      [w.id, p.email, t.id],
    );
    await q(
      `insert into center_students
         (workspace_id, full_name, phone, user_id, created_by_user_id, student_number, card_code)
       values ($1, $2, $3, $4, $5, 1001, 'CLOSE234')`,
      [w.id, name, phone, p.id, t.id],
    );
    await q('insert into student_guardians (student_user_id, guardian_user_id) values ($1, $2)', [
      p.id,
      parent.id,
    ]);
    await q(
      `insert into notifications (user_id, kind, params) values
       ($1, 'FAMILY_WEEK', $2), ($1, 'FAMILY_WEEK', '{"name":"Another child"}'),
       ($3, 'FOLLOWUP_DUE', $4), ($5, 'HELP_REPLIED', '{}')`,
      [parent.id, JSON.stringify({ name }), t.id, JSON.stringify({ student: name }), p.id],
    );

    await close(p).expect(200);
    expect(await keeper(Date.now() + 29 * DAY)).toBe(0);
    // Whoever else closed in the tests above is due as well.
    expect(await keeper(Date.now() + 31 * DAY)).toBeGreaterThan(0);

    const [user] = await q('select * from users where id = $1', [p.id]);
    expect(user).toMatchObject({ full_name: ERASED_NAME, phone: null, email: null });
    expect(user.deleted_at).not.toBeNull();

    // Every text and JSON column of the database, whichever module added it. The activity log
    // is allowed the address a call came from, never the name, phone or email.
    const columns = await q(
      `select c.table_name t, c.column_name c from information_schema.columns c
       join information_schema.tables x using (table_schema, table_name)
       where c.table_schema = 'public' and x.table_type = 'BASE TABLE'
         and c.data_type in ('text', 'jsonb', 'character varying')`,
    );
    const left: string[] = [];
    for (const row of columns) {
      const [table, c] = [String(row.t), String(row.c)];
      const [{ hit }] = await q(
        `select exists (select 1 from "${table}" where "${c}"::text like any ($1)) hit`,
        [[`%${name}%`, `%${phone}%`, `%${p.email}%`]],
      );
      if (hit) left.push(`${table}.${c}`);
    }
    expect(left).toEqual([]);

    const [seat] = await q('select status from workspace_students where student_user_id = $1', [
      p.id,
    ]);
    expect(seat.status).toBe('REMOVED');
    const [link] = await q('select ended_at from student_guardians where student_user_id = $1', [
      p.id,
    ]);
    expect(link.ended_at).not.toBeNull();
    expect(await q('select 1 from notifications where user_id = $1', [p.id])).toHaveLength(0);
    const names = await q(
      `select params ->> 'name' as name from notifications where user_id = $1`,
      [parent.id],
    );
    expect(names.map((r) => r.name).sort()).toEqual(['Another child', ERASED_NAME].sort());
    expect(
      await q(`select 1 from audit_logs where entity_id = $1 and action = 'user.erase'`, [p.id]),
    ).toHaveLength(1);

    // Gone for good, and free for a new account.
    await login(p, { restore: true }).expect(401);
    await app.get(RedisService).client.flushall(); // the sign-ups above used up the hourly limit
    await http
      .post('/api/v1/auth/register')
      .send({
        fullName: 'A new person',
        identifier: p.email,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType: 'STUDENT',
        device: device('fresh-device'),
      })
      .expect(201);
  });
});
