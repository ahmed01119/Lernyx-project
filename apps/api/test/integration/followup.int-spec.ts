import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AlertRuleSetting,
  CourseDetail,
  FollowupDetail,
  FollowupPage,
  HelpRequestDetail,
  NotificationPage,
} from '@edu/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { DatabaseService } from '../../src/database/database.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { AlertWatch } from '../../src/modules/learning/application/alert-watch.js';
import { FollowupWatch } from '../../src/modules/learning/application/followup-watch.js';
import { HelpWatch } from '../../src/modules/support/application/help-watch.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-media-'));

// Student follow-up over HTTP (M4.4a): the morning's rules, the list, taking a student, calls,
// closing alerts, the rules page, and the team told about help requests waiting too long.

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
  id: `followup-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});
const cairoDay = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

describe('learning: student follow-up', () => {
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
    const identifier = `user${n}.followup@example.com`;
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
    const slug = `followup-teacher-${next()}`;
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

  async function member(workspaceId: string, permissions: string[]) {
    const user = await signUp('STUDENT');
    await owner.pool.query(
      `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
      [workspaceId, user.userId, permissions],
    );
    return { ...user, headers: as(user.token, workspaceId) };
  }

  const bell = async (token: string) =>
    (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
      .body as NotificationPage;

  const list = async (headers: Record<string, string>, query = '') =>
    (await http.get(`${api}/followup${query}`).set(headers).expect(200)).body as FollowupPage;

  const rulesOf = (page: FollowupPage, studentId: string) =>
    page.data
      .find((s) => s.student.id === studentId)
      ?.alerts.map((a) => a.rule)
      .sort();

  it('works out the rules every morning, once per case, and closes what went away', async () => {
    const c = await course();
    const { headers } = c.teacher;
    // One lesson out is enough to be behind here.
    const rules = (await http.get(`${api}/alert-rules`).set(headers).expect(200)).body
      .data as AlertRuleSetting[];
    const set = rules.map((r) =>
      r.rule === 'BEHIND' ? { ...r, value: 1 } : r.rule === 'LOW_SCORE' ? { ...r, value: 70 } : r,
    );
    await http
      .put(`${api}/alert-rules`)
      .set(headers)
      .send({ rules: [set[0], set[0], ...set.slice(2)] })
      .expect(400);
    await http
      .put(`${api}/alert-rules`)
      .set(headers)
      .send({ rules: set.map((r) => (r.rule === 'INACTIVE' ? { ...r, value: 1000 } : r)) })
      .expect(400);
    await http.put(`${api}/alert-rules`).set(headers).send({ rules: set }).expect(200);

    // A never watched; B sat the exam and did badly; C's access ends in 2 days.
    const a = await holder(c, { daysAgo: 10 });
    const b = await holder(c, { daysAgo: 10 });
    const cc = await holder(c, { endsOn: cairoDay(2) });
    await owner.pool.query(
      `insert into exam_attempts (workspace_id, exam_id, student_user_id, number, question_order, option_order, submitted_at, score, max_score)
       values ($1, $2, $3, 1, '{}', '{}', now() - interval '2 days', 0, 2)`,
      [c.teacher.workspaceId, c.examId, b.userId],
    );
    await owner.pool.query(
      `update exams set closes_at = now() - interval '1 day' where lesson_id = $1`,
      [c.examId],
    );

    const watch = app.get(AlertWatch);
    expect(await watch.run()).toBeGreaterThanOrEqual(6);
    let page = await list(headers);
    expect(rulesOf(page, a.userId)).toEqual(['BEHIND', 'INACTIVE', 'MISSED_EXAM']);
    expect(rulesOf(page, b.userId)).toEqual(['BEHIND', 'INACTIVE', 'LOW_SCORE']);
    expect(rulesOf(page, cc.userId)).toEqual(['ACCESS_ENDING']);
    const ofA = page.data.find((s) => s.student.id === a.userId)!;
    expect(ofA.alerts.find((x) => x.rule === 'INACTIVE')).toMatchObject({
      course: { id: c.course.id, title: 'Physics, term one' },
      details: { days: 10, never: true },
    });
    expect(page.data.find((s) => s.student.id === b.userId)!.alerts).toContainEqual(
      expect.objectContaining({
        rule: 'LOW_SCORE',
        details: { title: 'Motion quiz', percent: 0, exam: true },
      }),
    );
    expect(page.counts).toEqual({ ALL: 3, MINE: 0, DUE: 0 });
    // The team hears once, folded: three students are new to the list.
    const told = (await bell(c.teacher.token)).data.find((n) => n.kind === 'FOLLOWUP_ALERTS')!;
    expect(told).toMatchObject({ count: 3, link: `/w/${c.teacher.slug}/followup` });

    // The next morning finds the same cases: nothing new, nobody told again.
    expect(await watch.run()).toBe(0);
    expect((await list(headers)).data.flatMap((s) => s.alerts)).toHaveLength(7);
    expect(
      (await bell(c.teacher.token)).data.find((n) => n.kind === 'FOLLOWUP_ALERTS')!.count,
    ).toBe(3);

    // A watches the lesson: not inactive nor behind any more, closed by themselves.
    await owner.pool.query(
      `insert into lesson_progress (user_id, lesson_id, workspace_id, course_id, percent, completed_at)
       values ($1, $2, $3, $4, 100, now())`,
      [a.userId, c.lessonId, c.teacher.workspaceId, c.course.id],
    );
    await watch.run();
    page = await list(headers);
    expect(rulesOf(page, a.userId)).toEqual(['MISSED_EXAM']);
    const detail = (await http.get(`${api}/followup/${a.userId}`).set(headers).expect(200)).body
      .data as FollowupDetail;
    expect(detail.closed.map((x) => [x.rule, x.status, x.closedBy])).toEqual(
      expect.arrayContaining([
        ['INACTIVE', 'RESOLVED', null],
        ['BEHIND', 'RESOLVED', null],
      ]),
    );
    expect(detail.lastWatchedAt).not.toBeNull();

    // Filters: by rule and course.
    expect((await list(headers, '?rule=LOW_SCORE')).data.map((s) => s.student.id)).toEqual([
      b.userId,
    ]);
    const courses = (await http.get(`${api}/followup/courses`).set(headers).expect(200)).body.data;
    expect(courses).toEqual([{ id: c.course.id, title: 'Physics, term one' }]);

    // A rule switched off closes its alerts the next morning.
    await http
      .put(`${api}/alert-rules`)
      .set(headers)
      .send({ rules: set.map((r) => (r.rule === 'ACCESS_ENDING' ? { ...r, enabled: false } : r)) })
      .expect(200);
    await watch.run();
    expect(rulesOf(await list(headers), cc.userId)).toBeUndefined();
  });

  it('follows a student up: taking, calls, the next call, and closing alerts', async () => {
    const c = await course();
    const { headers, workspaceId } = c.teacher;
    const student = await holder(c, { daysAgo: 10 });
    const viewer = await member(workspaceId, ['learning.alert.view']);
    const followers = ['learning.alert.view', 'learning.followup.manage'];
    const x = await member(workspaceId, followers);
    const y = await member(workspaceId, followers);
    await app.get(RedisService).client.flushall();
    await app.get(AlertWatch).run();
    const path = `${api}/followup/${student.userId}`;

    // Reading needs the view; acting the follow-up permission; settings the manage one.
    await http.get(`${api}/followup`).set(viewer.headers).expect(200);
    await http.post(`${path}/take`).set(viewer.headers).expect(403);
    await http.put(`${api}/alert-rules`).set(x.headers).send({ rules: [] }).expect(403);
    const stranger = await signUp('STUDENT');
    await http.get(`${api}/followup/${stranger.userId}`).set(headers).expect(404);

    // X takes the student; Y cannot take them over, the teacher can.
    let d = (await http.post(`${path}/take`).set(x.headers).expect(200)).body
      .data as FollowupDetail;
    expect(d.holder).toMatchObject({ id: x.userId });
    expect((await http.post(`${path}/take`).set(y.headers).expect(409)).body.code).toBe(
      'FOLLOWUP_TAKEN',
    );
    await http.post(`${path}/release`).set(y.headers).expect(409);
    expect((await list(x.headers, '?tab=MINE')).data.map((s) => s.student.id)).toEqual([
      student.userId,
    ]);

    // X calls: no answer, and sets the next call for later.
    const nextAt = new Date(Date.now() + 3_600_000).toISOString();
    await http
      .post(`${path}/contacts`)
      .set(x.headers)
      .send({ method: 'CALL', outcome: 'NO_ANSWER', nextAt: '2020-01-01T10:00:00.000Z' })
      .expect(400);
    d = (
      await http
        .post(`${path}/contacts`)
        .set(x.headers)
        .send({ method: 'CALL', outcome: 'NO_ANSWER', note: 'Phone off.', nextAt })
        .expect(201)
    ).body.data as FollowupDetail;
    expect(d.nextAt).toBe(nextAt);
    expect(d.contacts[0]).toMatchObject({
      method: 'CALL',
      outcome: 'NO_ANSWER',
      note: 'Phone off.',
      by: { id: x.userId },
    });
    // A call set for later moves the student below the others; once due, they come first.
    const other = await holder(c, { daysAgo: 10 });
    await app.get(AlertWatch).run();
    expect((await list(headers)).data.map((s) => s.student.id)).toEqual([
      other.userId,
      student.userId,
    ]);
    await owner.pool.query(
      `update student_followups set next_at = now() - interval '1 minute' where student_user_id = $1`,
      [student.userId],
    );
    expect((await list(headers)).data.map((s) => s.student.id)).toEqual([
      student.userId,
      other.userId,
    ]);
    expect((await list(headers)).counts.DUE).toBe(1);
    // The worker tells X once.
    expect(await app.get(FollowupWatch).run()).toBe(1);
    expect(await app.get(FollowupWatch).run()).toBe(0);
    expect((await bell(x.token)).data[0]).toMatchObject({
      kind: 'FOLLOWUP_DUE',
      link: `/w/${c.teacher.slug}/followup`,
    });

    // The teacher takes the student over; Y writes a WhatsApp chat without a next call.
    await http.post(`${path}/take`).set(headers).expect(200);
    d = (
      await http
        .post(`${path}/contacts`)
        .set(y.headers)
        .send({ method: 'WHATSAPP', outcome: 'PROMISED' })
        .expect(201)
    ).body.data as FollowupDetail;
    expect(d.holder?.id).toBe(c.teacher.userId);
    expect(d.nextAt).toBeNull();
    expect(d.contacts.map((k) => k.method)).toEqual(['WHATSAPP', 'CALL']);

    // Closing: setting aside needs a reason; a closed case stays closed while it lasts.
    const ids = d.alerts.map((a) => a.id);
    await http
      .post(`${path}/alerts/close`)
      .set(x.headers)
      .send({ alertIds: ids, as: 'DISMISSED' })
      .expect(400);
    d = (
      await http
        .post(`${path}/alerts/close`)
        .set(x.headers)
        .send({ alertIds: ids, as: 'DISMISSED', reason: 'Travelling this month.' })
        .expect(200)
    ).body.data as FollowupDetail;
    expect(d.alerts).toEqual([]);
    expect(d.closed[0]).toMatchObject({
      status: 'DISMISSED',
      reason: 'Travelling this month.',
      closedBy: { id: x.userId },
    });
    await app.get(AlertWatch).run();
    expect((await list(headers)).data.map((s) => s.student.id)).toEqual([other.userId]);

    // What the team writes never reaches the student, even in the teacher's scope.
    const inScope = await app.get(DatabaseService).transaction(
      async (tx) =>
        (await tx.execute(
          sql`select (select count(*)::int from student_alerts) as alerts,
                       (select count(*)::int from followup_contacts) as calls`,
        )) as unknown as { rows: { alerts: number; calls: number }[] },
      { workspaceId, userId: student.userId },
    );
    // Only the other student's alert shows; this student's alert and calls are hidden.
    expect(inScope.rows[0]).toEqual({ alerts: 1, calls: 0 });

    // Each action is in the assistants' activity.
    const actions = await owner.pool.query<{ action: string }>(
      `select action from audit_logs where workspace_id = $1 and action like 'learning.%'`,
      [workspaceId],
    );
    expect(new Set(actions.rows.map((r) => r.action))).toEqual(
      new Set(['learning.followup.take', 'learning.followup.contact', 'learning.alert.close']),
    );
  });

  it('tells the team about help requests waiting longer than the rule', async () => {
    const c = await course();
    const { headers, workspaceId } = c.teacher;
    const student = await holder(c);
    const helper = await member(workspaceId, ['support.ticket.view', 'support.ticket.reply']);
    await app.get(RedisService).client.flushall();
    const asked = (
      await http
        .post(`/api/v1/learn/t/${c.teacher.slug}/help`)
        .set(as(student.token))
        .field('kind', 'LESSON')
        .field('lessonId', c.lessonId)
        .field('body', 'Why is speed never negative?')
        .expect(201)
    ).body.data as HelpRequestDetail;
    const watch = app.get(HelpWatch);
    // Not long enough yet.
    expect(await watch.late()).toBe(0);
    await owner.pool.query(
      `update tickets set last_at = now() - interval '25 hours' where id = $1`,
      [asked.id],
    );
    expect(await watch.late()).toBe(1);
    expect(await watch.late()).toBe(0);
    for (const token of [c.teacher.token, helper.token]) {
      expect((await bell(token)).data.find((n) => n.kind === 'HELP_LATE')).toMatchObject({
        params: expect.objectContaining({ hours: 24, title: 'Speed' }),
        link: `/w/${c.teacher.slug}/help/${asked.id}`,
      });
    }

    // Held by a member: only they hear, after a new wait. With the rule off, nobody does.
    await http.post(`${api}/help/${asked.id}/claim`).set(helper.headers).expect(200);
    const waitAgain = (hours: number) =>
      owner.pool.query(
        `update tickets set last_at = now() - make_interval(hours => $2),
           late_told_at = now() - make_interval(hours => $2 + 1) where id = $1`,
        [asked.id, hours],
      );
    await waitAgain(25);
    expect(await watch.late()).toBe(1);
    expect((await bell(helper.token)).data.find((n) => n.kind === 'HELP_LATE')!.count).toBe(2);
    expect((await bell(c.teacher.token)).data.find((n) => n.kind === 'HELP_LATE')!.count).toBe(1);

    const rules = (await http.get(`${api}/alert-rules`).set(headers).expect(200)).body
      .data as AlertRuleSetting[];
    await http
      .put(`${api}/alert-rules`)
      .set(headers)
      .send({ rules: rules.map((r) => (r.rule === 'HELP_WAITING' ? { ...r, enabled: false } : r)) })
      .expect(200);
    await waitAgain(48);
    expect(await watch.late()).toBe(0);
    expect((await bell(helper.token)).data.find((n) => n.kind === 'HELP_LATE')!.count).toBe(2);
  });
});
