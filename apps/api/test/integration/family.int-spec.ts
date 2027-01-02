import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ChildPage,
  ChildWeek,
  CourseDetail,
  FamilyPerson,
  MyParents,
  ParentCode,
  WeekMessageSettings,
} from '@edu/shared';
import { addDays, lastFullWeek } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AccessLookup } from '../../src/modules/commerce/application/access-lookup.js';
import type { WeekMessage } from '../../src/modules/family/application/week-sender.port.js';
import { WeekMessenger } from '../../src/modules/family/application/week-messenger.js';
import { WeekSummary } from '../../src/modules/family/application/week-summary.js';
import { WeeklyWatch } from '../../src/modules/family/application/weekly-watch.js';
import { FamilyRepository } from '../../src/modules/family/infrastructure/family.repository.js';
import { WeekMessageRepository } from '../../src/modules/family/infrastructure/week-message.repository.js';
import { AccountDirectory } from '../../src/modules/identity/application/account-directory.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import { HelpWatch } from '../../src/modules/support/application/help-watch.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Parents over HTTP (M6.1): the code a student gives, the child's page, limits, and ending it.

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
  id: `family-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('family: parents and children', () => {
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

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT') {
    const n = next();
    const identifier = `user${n}.family@example.com`;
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
    const slug = `family-teacher-${next()}`;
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
    return { headers: as(teacher.token, workspaceId), workspaceId, ...teacher, slug };
  }

  const api = '/api/v1/workspace';

  /**
   * A course published 10 days ago with one lesson that has a ready video, and an exam of one
   * question that closed yesterday.
   */
  async function course() {
    const teacher = await teacherWorkspace();
    const { headers, workspaceId } = teacher;
    const c = (
      await http
        .post(`${api}/courses`)
        .set(headers)
        .send({ title: 'Physics, term one', gradeLevelId, subjectId })
        .expect(201)
    ).body.data as CourseDetail;
    const base = `${api}/courses/${c.id}`;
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
    await http
      .post(`${api}/exams/${item.id}/questions`)
      .set(headers)
      .send({ kind: 'TRUE_FALSE', body: 'Speed can be negative.', points: 2, answer: false })
      .expect(201);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    const media = await owner.pool.query<{ id: string }>(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
       select $1, 'VIDEO', 'READY', 'LOCAL', 'x', 'speed.mp4', 'video/mp4', 1000, owner_user_id
       from workspaces where id = $1 returning id`,
      [workspaceId],
    );
    await owner.pool.query(
      `insert into lesson_media (workspace_id, lesson_id, media_asset_id, position) values ($1, $2, $3, 1)`,
      [workspaceId, lesson.id, media.rows[0].id],
    );
    await owner.pool.query(
      `update courses set publish_at = now() - interval '10 days' where id = $1`,
      [c.id],
    );
    return { teacher, course: c, lessonId: lesson.id, examId: item.id };
  }

  async function holder(
    c: Awaited<ReturnType<typeof course>>,
    opts: { daysAgo?: number; endsOn?: string | null } = {},
  ) {
    const student = await signUp('STUDENT');
    await http
      .post(`${api}/access`)
      .set(c.teacher.headers)
      .send({
        identifier: student.email,
        target: { kind: 'COURSE', id: c.course.id },
        endsOn: opts.endsOn ?? null,
      })
      .expect(201);
    if (opts.daysAgo) {
      await owner.pool.query(
        `update access_grants set created_at = now() - make_interval(days => $2) where student_user_id = $1`,
        [student.userId, opts.daysAgo],
      );
    }
    return { ...student, headers: as(student.token) };
  }

  const cairoDay = (offsetDays = 0) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
      new Date(Date.now() + offsetDays * 86_400_000),
    );

  const family = '/api/v1/family';

  const makeCode = async (token: string) =>
    ((await http.post(`${family}/parents/code`).set(as(token)).expect(201)).body.data as ParentCode)
      .code;

  const addChild = (token: string, code: string) =>
    http.post(`${family}/children`).set(as(token)).send({ code });

  const kindsOf = async (token: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(token)).expect(200)).body.data as {
        kind: string;
      }[]
    ).map((n) => n.kind);

  it('links a parent by the code and shows the child read only, until either ends it', async () => {
    const c = await course();
    const child = await holder(c, { endsOn: cairoDay(5) });
    const parent = await signUp('PARENT');
    const me = await http.get('/api/v1/me').set(as(parent.token)).expect(200);
    expect(me.body.data.roles).toEqual(['PARENT']);

    // Before linking the child does not exist for them.
    await http.get(`${family}/children/${child.userId}`).set(as(parent.token)).expect(404);

    const code = await makeCode(child.token);
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    // However it is typed.
    const linked = (await addChild(parent.token, code.toLowerCase().replace('-', ' ')).expect(201))
      .body.data as FamilyPerson;
    expect(linked.id).toBe(child.userId);
    expect(await kindsOf(child.token)).toContain('FAMILY_LINKED');

    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now(), 1, 2)`,
      [c.teacher.workspaceId, c.examId, child.userId],
    );
    await owner.pool.query(
      `insert into lesson_progress (workspace_id, course_id, lesson_id, user_id, completed_at)
       values ($1, $2, $3, $4, now())`,
      [c.teacher.workspaceId, c.course.id, c.lessonId, child.userId],
    );
    const page = (
      await http.get(`${family}/children/${child.userId}`).set(as(parent.token)).expect(200)
    ).body.data as ChildPage;
    expect(page.teachers).toMatchObject([
      {
        slug: c.teacher.slug,
        holdings: [{ kind: 'COURSE', title: 'Physics, term one', lessons: 1, finished: 1 }],
      },
    ]);
    expect(page.marks).toMatchObject([{ title: 'Motion quiz', best: 1, maxScore: 2 }]);
    expect(page.marks[0]).not.toHaveProperty('bestAttemptId');
    expect(page.comingUp.map((i) => i.kind)).toEqual(['ACCESS_ENDS']);

    // Another parent sees nothing of this child, and cannot end the link.
    const stranger = await signUp('PARENT');
    await http.get(`${family}/children/${child.userId}`).set(as(stranger.token)).expect(404);
    await http.delete(`${family}/children/${child.userId}`).set(as(stranger.token)).expect(404);

    // The student ends it: the page closes at once and the parent is told.
    const mine = (await http.get(`${family}/parents`).set(as(child.token)).expect(200)).body
      .data as MyParents;
    expect(mine).toMatchObject({ parents: [{ id: parent.userId }], codeExpiresAt: null });
    await http.delete(`${family}/parents/${parent.userId}`).set(as(child.token)).expect(204);
    await http.get(`${family}/children/${child.userId}`).set(as(parent.token)).expect(404);
    expect(await kindsOf(parent.token)).toContain('FAMILY_ENDED');

    // Linked again with a new code, and ended by the parent.
    await addChild(parent.token, await makeCode(child.token)).expect(201);
    await http.delete(`${family}/children/${child.userId}`).set(as(parent.token)).expect(204);
    expect((await http.get(`${family}/children`).set(as(parent.token))).body.data).toEqual([]);
    expect(await kindsOf(child.token)).toContain('FAMILY_ENDED');
  });

  it('sums up a week for the parent, and tells them once', async () => {
    const c = await course();
    const child = await holder(c, { daysAgo: 30 });
    const parent = await signUp('PARENT');
    await addChild(parent.token, await makeCode(child.token)).expect(201);
    const from = lastFullWeek(cairoDay());
    const url = `${family}/children/${child.userId}/weeks`;
    const week = async () =>
      (await http.get(`${url}/${from}`).set(as(parent.token)).expect(200)).body.data as ChildWeek;

    // The exam closed on the week's Tuesday with nothing sent; one lesson watched and finished.
    const tuesday = `${addDays(from, 3)}T10:00:00Z`;
    await owner.pool.query(`update courses set publish_at = $2 where id = $1`, [
      c.course.id,
      `${addDays(from, -7)}T10:00:00Z`,
    ]);
    await owner.pool.query(`update exams set closes_at = $2 where lesson_id = $1`, [
      c.examId,
      tuesday,
    ]);
    await owner.pool.query(
      `insert into lesson_progress (workspace_id, course_id, lesson_id, user_id, completed_at)
       values ($1, $2, $3, $4, $5)`,
      [c.teacher.workspaceId, c.course.id, c.lessonId, child.userId, tuesday],
    );
    await owner.pool.query(
      `insert into watch_sessions (workspace_id, user_id, media_asset_id, lesson_id, watched_seconds, started_at)
       select $1, $2, m.media_asset_id, m.lesson_id, s.seconds, s.at::timestamptz
       from lesson_media m, (values (600, $4), (300, $5)) s(seconds, at) where m.lesson_id = $3`,
      // The second one is the Friday before.
      [c.teacher.workspaceId, child.userId, c.lessonId, tuesday, `${addDays(from, -1)}T10:00:00Z`],
    );
    const missed = await week();
    expect(missed).toMatchObject({
      from,
      to: addDays(from, 6),
      next: null,
      teachers: [{ slug: c.teacher.slug, watchedMinutes: 10, lessonsFinished: 1 }],
      marks: [],
      missed: [{ id: c.examId, kind: 'EXAM', title: 'Motion quiz' }],
    });

    // Sent in time after all: a mark, not missed.
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', $4, 2, 2)`,
      [c.teacher.workspaceId, c.examId, child.userId, tuesday],
    );
    expect(await week()).toMatchObject({ missed: [], marks: [{ best: 2, maxScore: 2 }] });

    // Only full weeks, and only for the child's own parent.
    await http
      .get(`${url}/${addDays(from, 7)}`)
      .set(as(parent.token))
      .expect(404);
    await http
      .get(`${url}/${addDays(from, 1)}`)
      .set(as(parent.token))
      .expect(404);
    const stranger = await signUp('PARENT');
    await http.get(`${url}/${from}`).set(as(stranger.token)).expect(404);

    const watch = new WeeklyWatch(
      app.get(DatabaseService),
      app.get(FamilyRepository, { strict: false }),
      app.get(AccessLookup, { strict: false }),
      app.get(AccountDirectory, { strict: false }),
      app.get(Notifier, { strict: false }),
    );
    expect(await watch.run()).toBeGreaterThanOrEqual(1);
    await watch.run();
    expect((await kindsOf(parent.token)).filter((k) => k === 'FAMILY_WEEK')).toHaveLength(1);
  });

  it('sends the week on WhatsApp once, to a parent who asked and confirmed a phone', async () => {
    const c = await course();
    const child = await holder(c, { daysAgo: 30 });
    const parent = await signUp('PARENT');
    const quiet = await signUp('PARENT');
    for (const p of [parent, quiet]) {
      await addChild(p.token, await makeCode(child.token)).expect(201);
    }
    const url = `${family}/week-messages`;
    const settings = async () =>
      (await http.get(url).set(as(parent.token)).expect(200)).body.data as WeekMessageSettings;
    const turn = (on: boolean) => http.put(url).set(as(parent.token)).send({ on });
    expect(await settings()).toEqual({ available: true, phone: null, on: false });
    expect((await turn(true).expect(409)).body.code).toBe('PHONE_REQUIRED');

    const phone = '+201099887766';
    const added = await http
      .post('/api/v1/me/identifiers')
      .set(as(parent.token))
      .send({ identifier: phone })
      .expect(200);
    await http
      .post('/api/v1/me/identifiers/confirm')
      .set(as(parent.token))
      .send({
        verificationId: added.body.data.verificationId,
        code: otp.sent.findLast((m) => m.destination === phone)!.code,
      })
      .expect(200);
    expect((await turn(true).expect(200)).body.data).toEqual({ available: true, phone, on: true });

    const sent: WeekMessage[] = [];
    let refuse = true;
    const get = <T>(type: new (...args: never[]) => T) => app.get(type, { strict: false });
    const messenger = new WeekMessenger(
      get(DatabaseService),
      get(WeekMessageRepository),
      get(AccessLookup),
      get(AccountDirectory),
      get(WeekSummary),
      {
        ready: true,
        send: (m) => (refuse ? Promise.reject(new Error('refused')) : void sent.push(m)) as never,
      },
    );
    // Refused: tried again an hour later, not before.
    expect(await messenger.run()).toBe(0);
    refuse = false;
    expect(await messenger.run()).toBe(0);
    const later = async () => {
      await owner.pool.query('alter table week_messages disable trigger user');
      await owner.pool.query(`update week_messages set updated_at = now() - interval '2 hours'`);
      await owner.pool.query('alter table week_messages enable trigger user');
    };
    await later();
    // Two workers at once send it once.
    const runs = await Promise.all([messenger.run(), messenger.run()]);
    expect(runs[0] + runs[1]).toBe(1);
    const from = lastFullWeek(cairoDay());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: phone,
      locale: 'ar',
      page: `${child.userId}/week/${from}`,
    });
    expect(sent[0].values).toHaveLength(7);
    await later();
    expect(await messenger.run()).toBe(0);

    // Off: the next week is not sent.
    await turn(false).expect(200);
    expect(await settings()).toMatchObject({ phone, on: false });
    expect(await messenger.run(new Date(Date.now() + 7 * 86_400_000))).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('takes a complaint from a parent, and keeps one about the team for the owner', async () => {
    const c = await course();
    const child = await holder(c, { daysAgo: 30 });
    const parent = await signUp('PARENT');
    await addChild(parent.token, await makeCode(child.token)).expect(201);
    const mine = '/api/v1/me/complaints';
    const desk = '/api/v1/workspace/complaints';
    const send = (token: string, fields: Record<string, string>) =>
      http
        .post(mine)
        .set(as(token))
        .field({ slug: c.teacher.slug, body: 'It is late', ...fields });

    // A member who handles complaints, and one who answers help requests only.
    const member = async (permission: string) => {
      const m = await signUp('STUDENT');
      await owner.pool.query(
        `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
        [c.teacher.workspaceId, m.userId, [permission]],
      );
      return { ...m, headers: as(m.token, c.teacher.workspaceId) };
    };
    const handler = await member('support.complaint.manage');
    const support = await member('support.ticket.view');

    // Only for a child they follow, and only to that child's teachers.
    const places = await http.get(`${mine}/places`).set(as(parent.token)).expect(200);
    expect(places.body.data).toMatchObject([{ slug: c.teacher.slug, child: { id: child.userId } }]);
    await send(parent.token, { topic: 'PAYMENT' }).expect(404);
    const stranger = await signUp('PARENT');
    await send(stranger.token, { topic: 'PAYMENT', childId: child.userId }).expect(404);

    const made = await send(parent.token, { topic: 'PAYMENT', childId: child.userId }).expect(201);
    const id = made.body.data.id as string;
    const secret = (await send(child.token, { topic: 'STAFF' }).expect(201)).body.data.id as string;

    // The child never sees the parent's, nor anyone else; help requests do not count it.
    await http.get(`${mine}/${id}`).set(as(child.token)).expect(404);
    await http.get(`${mine}/${id}`).set(as(stranger.token)).expect(404);
    await http.get(`/api/v1/me/help/${id}`).set(as(parent.token)).expect(404);
    await http.get(desk).set(support.headers).expect(403);
    await http.get(`/api/v1/workspace/help/${id}`).set(support.headers).expect(404);
    const help = await http.get('/api/v1/workspace/help').set(support.headers).expect(200);
    expect(help.body).toMatchObject({ total: 0, waiting: 0 });

    // The one about the team is the owner's alone.
    const seen = await http.get(desk).set(handler.headers).expect(200);
    expect(seen.body.data.map((x: { id: string }) => x.id)).toEqual([id]);
    await http.get(`${desk}/${secret}`).set(handler.headers).expect(404);
    await http.post(`${desk}/${secret}/close`).set(handler.headers).expect(404);
    const all = await http.get(desk).set(c.teacher.headers).expect(200);
    expect(all.body.total).toBe(2);
    expect(await kindsOf(handler.token)).toEqual(['COMPLAINT_WAITING']);

    // Answered, answered back, closed.
    await http
      .post(`${desk}/${id}/replies`)
      .set(handler.headers)
      .field({ body: 'Sorry' })
      .expect(200);
    const back = await http
      .post(`${mine}/${id}/replies`)
      .set(as(parent.token))
      .field({ body: 'Still late' })
      .expect(200);
    expect(back.body.data).toMatchObject({ status: 'NEW', messages: 3 });
    await http.post(`${desk}/${id}/close`).set(handler.headers).expect(200);
    await http
      .post(`${mine}/${id}/replies`)
      .set(as(parent.token))
      .field({ body: 'Wait' })
      .expect(409);
    expect(await kindsOf(parent.token)).toEqual(
      expect.arrayContaining(['COMPLAINT_REPLIED', 'COMPLAINT_CLOSED']),
    );

    // Three open at a time.
    for (let i = 0; i < 2; i++) await send(child.token, { topic: 'OTHER' }).expect(201);
    await send(child.token, { topic: 'OTHER' }).expect(409);
  });

  it('takes an unsettled complaint to Lernova, once', async () => {
    const c = await course();
    const child = await holder(c, { daysAgo: 30 });
    const other = await teacherWorkspace();
    const mine = '/api/v1/me/complaints';
    const desk = '/api/v1/workspace/complaints';
    const lernova = '/api/v1/admin/complaints';
    const body = { body: 'Nobody answered' };
    const make = async () =>
      (
        await http
          .post(mine)
          .set(as(child.token))
          .field({ slug: c.teacher.slug, topic: 'PAYMENT', body: 'I paid twice' })
          .expect(201)
      ).body.data.id as string;
    const id = await make();
    const kept = await make();

    const admin = await signUp('STUDENT');
    const { secret } = await createPlatformAdmin(
      app.get(DatabaseService).db,
      admin.email,
      'integration-test-data-key-0123456789',
    );
    await http
      .post('/api/v1/admin/session/verify')
      .set(as(admin.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    await http.get(lernova).set(as(c.teacher.token)).expect(404);

    // Too early; and Lernova sees nothing before it is taken there.
    await http.post(`${mine}/${id}/escalate`).set(as(child.token)).field(body).expect(409);
    await http.get(`${lernova}/${id}`).set(as(admin.token)).expect(404);
    await owner.pool.query(
      `update ticket_messages set created_at = now() - interval '4 days' where ticket_id = $1`,
      [id],
    );
    const ready = await http.get(`${mine}/${id}`).set(as(child.token)).expect(200);
    expect(ready.body.data).toMatchObject({ canEscalate: true, escalated: false });
    await http.post(`${mine}/${id}/escalate`).set(as(child.token)).field(body).expect(200);
    await http.post(`${mine}/${id}/escalate`).set(as(child.token)).field(body).expect(409);

    const queue = await http.get(lernova).set(as(admin.token)).expect(200);
    expect(queue.body.data.map((x: { id: string }) => x.id)).toEqual([id]);
    await http.get(`${lernova}/${kept}`).set(as(admin.token)).expect(404);

    // The team may answer, not close; it stays Lernova's turn until Lernova answers.
    await http.post(`${desk}/${id}/close`).set(c.teacher.headers).expect(409);
    const team = await http
      .post(`${desk}/${id}/replies`)
      .set(c.teacher.headers)
      .field({ body: 'We will check' })
      .expect(200);
    expect(team.body.data.status).toBe('NEW');
    await http
      .post(`${lernova}/${id}/replies`)
      .set(as(admin.token))
      .field({ body: 'Refund it' })
      .expect(200);
    const seen = await http.get(`${mine}/${id}`).set(as(child.token)).expect(200);
    expect(seen.body.data.status).toBe('ANSWERED');
    expect(seen.body.data.thread.at(-1)).toMatchObject({ fromPlatform: true, author: '' });

    // The timer closes quiet complaints, but not one with Lernova.
    await owner.pool.query(
      `update tickets set answered_at = now() - interval '8 days' where id = $1`,
      [id],
    );
    await app.get(HelpWatch, { strict: false }).run();
    const still = await http.get(`${lernova}/${id}`).set(as(admin.token)).expect(200);
    expect(still.body.data.status).toBe('ANSWERED');

    const closed = await http.post(`${lernova}/${id}/close`).set(as(admin.token)).expect(200);
    expect(closed.body.data.status).toBe('CLOSED');
    await http.post(`${mine}/${id}/escalate`).set(as(child.token)).field(body).expect(409);

    const told = ['COMPLAINT_PLATFORM_REPLIED', 'COMPLAINT_PLATFORM_CLOSED'];
    expect(await kindsOf(child.token)).toEqual(expect.arrayContaining(told));
    expect(await kindsOf(c.teacher.token)).toEqual(
      expect.arrayContaining(['COMPLAINT_ESCALATED', ...told]),
    );
    // Nobody of another workspace hears of it.
    expect(await kindsOf(other.token)).toEqual([]);

    // One the team closed may go to Lernova at once.
    await http.post(`${desk}/${kept}/close`).set(c.teacher.headers).expect(200);
    const back = await http
      .post(`${mine}/${kept}/escalate`)
      .set(as(child.token))
      .field(body)
      .expect(200);
    expect(back.body.data).toMatchObject({ status: 'NEW', closedAt: null, escalated: true });
  });

  it('uses a code once, only the latest, and only until it ends', async () => {
    const child = await signUp('STUDENT');
    const [first, second] = [await signUp('PARENT'), await signUp('PARENT')];
    const old = await makeCode(child.token);
    const code = await makeCode(child.token);
    expect((await addChild(first.token, old).expect(404)).body.code).toBe('PARENT_CODE_NOT_FOUND');

    // Two parents at the same moment: one gets it.
    const answers = await Promise.all([addChild(first.token, code), addChild(second.token, code)]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 404]);

    const late = await makeCode(child.token);
    await owner.pool.query(
      `update parent_codes set expires_at = now() - interval '1 minute' where student_user_id = $1`,
      [child.userId],
    );
    const third = await signUp('PARENT');
    await addChild(third.token, late).expect(404);
  });

  it('refuses the own code, a second link, too many parents, and accounts that do not study', async () => {
    const child = await signUp('STUDENT');
    const code = await makeCode(child.token);
    expect((await addChild(child.token, code).expect(409)).body.code).toBe('PARENT_CODE_OWN');

    // Refused codes stay usable: the same one links the first parent.
    const parent = await signUp('PARENT');
    await addChild(parent.token, code).expect(201);
    expect((await addChild(parent.token, await makeCode(child.token)).expect(409)).body.code).toBe(
      'CHILD_ALREADY_ADDED',
    );
    for (let i = 0; i < 3; i++) {
      await addChild((await signUp('PARENT')).token, await makeCode(child.token)).expect(201);
    }
    const full = await http.post(`${family}/parents/code`).set(as(child.token)).expect(409);
    expect(full.body).toMatchObject({ code: 'PARENT_LIMIT', limit: 4 });

    const refused = await http.post(`${family}/parents/code`).set(as(parent.token)).expect(403);
    expect(refused.body.code).toBe('STUDENT_ACCOUNT_REQUIRED');
  });

  it('stops an account after five wrong codes', async () => {
    const parent = await signUp('PARENT');
    for (let i = 0; i < 5; i++) await addChild(parent.token, 'ABCD-EFGH').expect(404);
    const blocked = await addChild(parent.token, 'ABCD-EFGH').expect(429);
    expect(blocked.body.code).toBe('CODE_TRIES_EXCEEDED');
    expect((await addChild(parent.token, 'ABC').expect(400)).body.errors).toEqual([
      { field: 'code', code: 'INVALID_PARENT_CODE' },
    ]);
  });

  it('signing up again before verifying keeps the last kind of account', async () => {
    const n = next();
    const identifier = `user${n}.family@example.com`;
    const register = (accountType: string) =>
      http.post('/api/v1/auth/register').send({
        fullName: `User ${n}`,
        identifier,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device: device(n),
      });
    await register('STUDENT').expect(201);
    await app.get(RedisService).client.flushall();
    const again = await register('PARENT').expect(201);
    const code = otp.sent.findLast((m) => m.destination === identifier)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: again.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    expect(verified.body.data.user.roles).toEqual(['PARENT']);
  });
});
