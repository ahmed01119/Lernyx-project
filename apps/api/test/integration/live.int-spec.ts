import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ComingUpItem,
  CourseDetail,
  LearnLesson,
  LiveAttendance,
  LiveDetail,
  LiveRecordingTicket,
  NotificationPage,
  PublicCourse,
  StudentLive,
} from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { AppError } from '../../src/common/errors/app-error.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import {
  LIVE_ROOMS,
  type LiveRooms,
  type RoomPerson,
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';
import { LiveRegister } from '../../src/modules/live/application/live-register.js';
import { RecordingKeeper } from '../../src/modules/live/application/recording-keeper.js';
import { LiveWatch } from '../../src/modules/live/application/live-watch.js';
import { LiveRepository } from '../../src/modules/live/infrastructure/live.repository.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AuditLogWriter } from '../../src/modules/admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../src/modules/commerce/application/access-lookup.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-live-'));

// Live classes over HTTP (M7.1–M7.3, D108, D109): settings, opening and ending, who may join and speak, and
// the class in the outline. The meeting server is a stand-in that remembers who is in each room.

type Entered = Seat & {
  hand: boolean;
  speaker: boolean;
  session: string;
  joinedAt: Date;
  recording?: boolean;
};

/** People "enter" a room as soon as they get a ticket. */
class FakeRooms implements LiveRooms {
  readonly ready = true;
  down = false;
  readonly rooms = new Map<string, Map<string, Entered>>();
  private room(name: string) {
    return this.down
      ? Promise.reject(new AppError('LIVE_UNAVAILABLE', 503))
      : Promise.resolve(this.rooms.get(name));
  }
  async open(name: string) {
    if (!(await this.room(name))) this.rooms.set(name, new Map());
  }
  async close(name: string) {
    await this.room(name);
    this.rooms.delete(name);
  }
  async people(name: string): Promise<RoomPerson[]> {
    const people = [...((await this.room(name))?.values() ?? [])];
    return people.map((p) => ({ ...p }));
  }
  ticket(name: string, seat: Seat) {
    this.rooms.get(name)?.set(seat.identity, {
      ...seat,
      hand: false,
      speaker: seat.host,
      session: `visit-${next()}`,
      joinedAt: new Date(),
    });
    return Promise.resolve({ url: 'wss://live.test', token: `${name}/${seat.identity}` });
  }
  async setSpeaker(name: string, identity: string, allowed: boolean) {
    const person = (await this.room(name))?.get(identity);
    if (!person || person.host) return false;
    Object.assign(person, { speaker: allowed, hand: false });
    return true;
  }
  async setRecording(name: string, identity: string, on: boolean) {
    const person = (await this.room(name))?.get(identity);
    if (person) person.recording = on;
    return !!person;
  }
  async setHand(name: string, identity: string, up: boolean) {
    const person = (await this.room(name))?.get(identity);
    if (person) person.hand = up;
    return !!person;
  }
}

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
  id: `live-device-${n}-${'z'.repeat(16)}`,
  platform: 'WEB',
  label: `Device ${n}`,
});

describe('live classes', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let rooms: FakeRooms;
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
      LIVEKIT_URL: 'wss://live.test',
      LIVEKIT_API_KEY: 'key',
      LIVEKIT_API_SECRET: 'secret',
    });
    otp = new Capture<OtpMessage>();
    rooms = new FakeRooms();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(LIVE_ROOMS)
      .useValue(rooms)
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
    rooms.down = false;
    await app.get(RedisService).client.flushall();
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER') {
    const n = next();
    const identifier = `user${n}.live@example.com`;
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
    const slug = `live-teacher-${next()}`;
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

  const HOUR = 3_600_000;
  const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();

  /** A published course with a lesson and a live class, set for the given time. */
  async function liveClass(startsAt: string | null = fromNow(HOUR / 2)) {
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
        .send({ unitId, title: 'Revision', kind: 'LIVE' })
        .expect(201)
    ).body.data as CourseDetail;
    const [lesson, item] = built.units[0].lessons;
    expect(built).toMatchObject({ lessonCount: 1, liveCount: 1, liveReady: true });
    expect(item.live).toEqual({ startsAt: null, durationMinutes: 60, state: 'NOT_SET' });
    const c = { teacher, course, lesson, id: item.id, url: `${api}/live/${item.id}` };
    if (startsAt) await set(c, { startsAt }).expect(200);
    const version = (await http.get(base).set(headers)).body.data.version as number;
    await http.post(`${base}/publish`).set(headers).send({ version }).expect(200);
    return c;
  }
  type Class = Awaited<ReturnType<typeof liveClass>>;

  function set(c: Pick<Class, 'teacher' | 'url'>, fields: Record<string, unknown>) {
    return http
      .patch(c.url)
      .set(c.teacher.headers)
      .send({ version: 1, title: 'Revision', description: '', durationMinutes: 60, ...fields });
  }
  const host = (c: Class, action: 'start' | 'end' | 'join') =>
    http.post(`${c.url}/${action}`).set(c.teacher.headers);
  const seat = (c: Class) => `${learn(c.teacher.slug)}/live/${c.id}`;

  async function student(c?: Class) {
    const s = await signUp('STUDENT');
    if (c) {
      await http
        .post(`${api}/access`)
        .set(c.teacher.headers)
        .send({ identifier: s.email, target: { kind: 'COURSE', id: c.course.id }, endsOn: null })
        .expect(201);
    }
    return { ...s, headers: as(s.token) };
  }

  it('shows to students once it has a time, with the time on the course page', async () => {
    const c = await liveClass(null);
    const pupil = await student(c);
    const outline = async () =>
      (
        (await http.get(`/api/v1/public/teachers/${c.teacher.slug}/courses/${c.course.id}`)).body
          .data as PublicCourse
      ).units[0].lessons;
    expect((await outline()).map((l) => l.kind)).toEqual(['LESSON']);
    await http.get(seat(c)).set(pupil.headers).expect(404);
    const refused = await host(c, 'start').expect(409);
    expect(refused.body.code).toBe('LIVE_NO_TIME');

    const startsAt = fromNow(48 * HOUR);
    const saved = (await set(c, { startsAt, description: 'Bring the book.' }).expect(200)).body
      .data as LiveDetail;
    expect(saved).toMatchObject({ state: 'SCHEDULED', startsAt, version: 2, timeLocked: false });
    expect((await outline())[1]).toMatchObject({ kind: 'LIVE', startsAt });
    const page = (await http.get(seat(c)).set(pupil.headers).expect(200)).body.data as StudentLive;
    expect(page).toMatchObject({
      description: 'Bring the book.',
      state: 'SCHEDULED',
      locked: false,
      canJoin: false,
    });
    const lesson = (
      await http
        .get(`${learn(c.teacher.slug)}/lessons/${c.lesson.id}`)
        .set(pupil.headers)
        .expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons.map((l) => l.kind)).toEqual(['LESSON', 'LIVE']);
  });

  it('refuses a stale save, a time gone by, and opening too early', async () => {
    const c = await liveClass(fromNow(48 * HOUR));
    expect((await set(c, { startsAt: null }).expect(409)).body.code).toBe('VERSION_CONFLICT');
    const past = await set(c, { version: 2, startsAt: fromNow(-HOUR) }).expect(400);
    expect(past.body.errors).toEqual([{ field: 'startsAt', code: 'INVALID' }]);
    expect((await host(c, 'start').expect(409)).body.code).toBe('LIVE_TOO_EARLY');
    expect((await host(c, 'join').expect(409)).body.code).toBe('LIVE_NOT_OPEN');
  });

  it('opens, seats the teacher and students, ends, and opens again', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    const join = () => http.post(`${seat(c)}/join`).set(pupil.headers);
    expect((await join().expect(409)).body.code).toBe('LIVE_NOT_OPEN');

    const open = (await host(c, 'start').expect(200)).body.data as LiveDetail;
    expect(open).toMatchObject({ state: 'LIVE', timeLocked: true, endedAt: null });
    // Opening twice changes nothing.
    expect((await host(c, 'start').expect(200)).body.data.version).toBe(open.version);
    await host(c, 'join').expect(200);
    expect((await join().expect(200)).body.data).toEqual({
      url: 'wss://live.test',
      token: `live-${c.id}/${pupil.userId}`,
    });
    const room = rooms.rooms.get(`live-${c.id}`)!;
    expect([...room.values()].map((p) => p.host)).toEqual([true, false]);

    const locked = await set(c, { version: open.version, startsAt: fromNow(HOUR) }).expect(409);
    expect(locked.body.code).toBe('LIVE_TIME_LOCKED');

    expect((await host(c, 'end').expect(200)).body.data.state).toBe('ENDED');
    expect(rooms.rooms.has(`live-${c.id}`)).toBe(false);
    expect((await join().expect(409)).body.code).toBe('LIVE_NOT_OPEN');
    const again = (await host(c, 'start').expect(200)).body.data as LiveDetail;
    expect(again).toMatchObject({ state: 'LIVE', startedAt: open.startedAt, endedAt: null });
  });

  it('keeps out who does not hold the course, unless the class is free', async () => {
    const c = await liveClass();
    await host(c, 'start').expect(200);
    const visitor = await student();
    const join = () => http.post(`${seat(c)}/join`).set(visitor.headers);
    const page = (await http.get(seat(c)).set(visitor.headers).expect(200)).body.data;
    expect(page).toMatchObject({ locked: true, canJoin: false });
    expect((await join().expect(403)).body.code).toBe('LIVE_LOCKED');
    // A student cannot act as the teacher, nor can another teacher.
    await http.post(`${c.url}/join`).set(as(visitor.token, c.teacher.workspaceId)).expect(404);
    const other = await teacherWorkspace();
    await http.post(`${c.url}/join`).set(other.headers).expect(404);

    await owner.pool.query(`update lessons set is_free_preview = true where id = $1`, [c.id]);
    await join().expect(200);
  });

  it('lets a student speak after a raised hand, and stops them', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    await host(c, 'start').expect(200);
    await host(c, 'join').expect(200);
    const hand = () =>
      http
        .put(`${seat(c)}/hand`)
        .set(pupil.headers)
        .send({ up: true });
    expect((await hand().expect(409)).body.code).toBe('LIVE_NOT_IN_ROOM');
    await http
      .post(`${seat(c)}/join`)
      .set(pupil.headers)
      .expect(200);
    await hand().expect(204);
    const me = () => rooms.rooms.get(`live-${c.id}`)!.get(pupil.userId)!;
    expect(me()).toMatchObject({ hand: true, speaker: false });

    const mic = (userId: string, allowed: boolean) =>
      http.put(`${c.url}/students/${userId}/mic`).set(c.teacher.headers).send({ allowed });
    await mic(pupil.userId, true).expect(204);
    expect(me()).toMatchObject({ hand: false, speaker: true });
    await mic(pupil.userId, false).expect(204);
    expect(me().speaker).toBe(false);
    const stranger = await student();
    expect((await mic(stranger.userId, true).expect(409)).body.code).toBe('LIVE_NOT_IN_ROOM');
  });

  it('is not open without its room, but ends without it', async () => {
    const c = await liveClass();
    rooms.down = true;
    expect((await host(c, 'start').expect(503)).body.code).toBe('LIVE_UNAVAILABLE');
    expect((await http.get(c.url).set(c.teacher.headers)).body.data.state).toBe('SCHEDULED');
    rooms.down = false;
    await host(c, 'start').expect(200);
    rooms.down = true;
    expect((await host(c, 'end').expect(200)).body.data.state).toBe('ENDED');
  });

  it('waits for nothing in a fixed order and holds no one back', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    const base = `${api}/courses/${c.course.id}`;
    const { version, units } = (await http.get(base).set(c.teacher.headers)).body
      .data as CourseDetail;
    await http.patch(base).set(c.teacher.headers).send({ version, fixedOrder: true }).expect(200);
    // The class first, then the lesson.
    await http
      .put(`${base}/outline`)
      .set(c.teacher.headers)
      .send({ units: [{ id: units[0].id, lessonIds: [c.id, c.lesson.id] }] })
      .expect(200);
    const lesson = (
      await http
        .get(`${learn(c.teacher.slug)}/lessons/${c.lesson.id}`)
        .set(pupil.headers)
        .expect(200)
    ).body.data as LearnLesson;
    expect(lesson.outline[0].lessons.map((l) => l.orderLocked)).toEqual([false, false]);
  });

  // ---- M7.2: the worker's watch, attendance, reminders ----

  const watch = () => {
    const repo = app.get(LiveRepository, { strict: false });
    return new LiveWatch(
      app.get(DatabaseService),
      repo,
      new LiveRegister(repo),
      app.get(AccessLookup, { strict: false }),
      app.get(Notifier, { strict: false }),
      app.get(AuditLogWriter, { strict: false }),
      app.get(RecordingKeeper, { strict: false }),
      rooms,
    );
  };
  const MINUTE = 60_000;
  const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
  const told = async (token: string, kind: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(as(token)).expect(200))
        .body as NotificationPage
    ).data.filter((n) => n.kind === kind);
  const enter = (c: Class, s: { headers: Record<string, string> }) =>
    http
      .post(`${seat(c)}/join`)
      .set(s.headers)
      .expect(200);

  it('keeps who came and for how long, over several visits, and who did not', async () => {
    const c = await liveClass();
    const [came, twice, absent] = [await student(c), await student(c), await student(c)];
    const list = async () =>
      (await http.get(`${c.url}/attendance`).set(c.teacher.headers).expect(200)).body
        .data as LiveAttendance;
    expect(await list()).toEqual({ startedAt: null, endedAt: null, present: [], absent: [] });

    await host(c, 'start').expect(200);
    await host(c, 'join').expect(200);
    // The teacher listening in as a student does is not a student.
    await http
      .post(`${seat(c)}/join`)
      .set(as(c.teacher.token))
      .expect(200);
    await enter(c, came);
    await enter(c, twice);
    const room = rooms.rooms.get(`live-${c.id}`)!;
    await watch().run(later(10));
    room.delete(twice.userId);
    await watch().run(later(20));
    await enter(c, twice);
    room.get(twice.userId)!.joinedAt = later(25);
    await watch().run(later(30));

    const { present, absent: missing } = await list();
    expect(present.map((p) => [p.id, p.minutes, p.holds])).toEqual([
      [came.userId, 30, true],
      [twice.userId, 15, true],
    ]);
    expect(missing.map((p) => [p.id, p.minutes])).toEqual([[absent.userId, 0]]);

    // Another teacher sees nothing of it.
    const other = await teacherWorkspace();
    await http.get(`${c.url}/attendance`).set(other.headers).expect(404);
  });

  it('notes who is there when the teacher ends it, before any look of the worker', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    await host(c, 'start').expect(200);
    await enter(c, pupil);
    await host(c, 'end').expect(200);
    const { body } = await http.get(`${c.url}/attendance`).set(c.teacher.headers).expect(200);
    expect(body.data.present).toEqual([
      expect.objectContaining({ id: pupil.userId, minutes: 1, inRoom: false }),
    ]);
  });

  it('ends a class half an hour after its last host left, and closes the room', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    await host(c, 'start').expect(200);
    await host(c, 'join').expect(200);
    await enter(c, pupil);
    const state = async () =>
      ((await http.get(c.url).set(c.teacher.headers)).body.data as LiveDetail).state;
    await watch().run(later(40));
    rooms.rooms
      .get(`live-${c.id}`)!
      .delete([...rooms.rooms.get(`live-${c.id}`)!.values()].find((p) => p.host)!.identity);
    await watch().run(later(65));
    expect(await state()).toBe('LIVE');
    // A server that does not answer says nothing about who is there.
    rooms.down = true;
    await watch().run(later(75));
    rooms.down = false;
    expect(await state()).toBe('LIVE');
    await watch().run(later(75));
    expect(await state()).toBe('ENDED');
    expect(rooms.rooms.has(`live-${c.id}`)).toBe(false);
    const { rows } = await owner.pool.query(
      `select actor_type, after from audit_logs where entity_id = $1 and action = 'live.class.end'`,
      [c.id],
    );
    expect(rows).toEqual([{ actor_type: 'SYSTEM', after: { byItself: true } }]);
  });

  it('reminds the course students once for each time set, and once when it starts', async () => {
    const c = await liveClass(fromNow(3 * HOUR));
    const pupil = await student(c);
    const visitor = await student();
    await watch().run();
    expect(await told(pupil.token, 'LIVE_SOON')).toHaveLength(0);
    await watch().run(later(155));
    await watch().run(later(156));
    const [reminder, ...rest] = await told(pupil.token, 'LIVE_SOON');
    expect(rest).toHaveLength(0);
    expect(reminder).toMatchObject({
      link: `/t/${c.teacher.slug}/c/${c.course.id}/live/${c.id}`,
      params: { title: 'Revision', course: 'Physics, term one' },
    });
    expect(await told(visitor.token, 'LIVE_SOON')).toHaveLength(0);

    // Saving the words alone does not remind again; a new time does.
    await set(c, { version: 2, startsAt: await startOf(c), description: 'Page 12.' }).expect(200);
    await watch().run(later(157));
    expect(await told(pupil.token, 'LIVE_SOON')).toHaveLength(1);
    await set(c, { version: 3, startsAt: fromNow(HOUR / 2 - MINUTE) }).expect(200);
    await watch().run();
    expect(await told(pupil.token, 'LIVE_SOON')).toHaveLength(2);

    await host(c, 'start').expect(200);
    await host(c, 'end').expect(200);
    await host(c, 'start').expect(200);
    expect(await told(pupil.token, 'LIVE_STARTED')).toHaveLength(1);
  });
  const startOf = async (c: Class) =>
    (await http.get(c.url).set(c.teacher.headers)).body.data.startsAt as string;

  it('says nothing of a hidden class', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    await owner.pool.query(`update lessons set visibility = 'HIDDEN' where id = $1`, [c.id]);
    await watch().run();
    await host(c, 'start').expect(200);
    expect(await told(pupil.token, 'LIVE_SOON')).toHaveLength(0);
    expect(await told(pupil.token, 'LIVE_STARTED')).toHaveLength(0);
  });

  it('is on the student’s coming-up card until it ends', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    const card = async () =>
      (
        (await http.get('/api/v1/learn/coming-up').set(pupil.headers).expect(200)).body
          .data as ComingUpItem[]
      ).map((i) => [i.kind, i.item?.id]);
    expect(await card()).toEqual([['LIVE_STARTS', c.id]]);
    await host(c, 'start').expect(200);
    expect(await card()).toEqual([['LIVE_NOW', c.id]]);
    await host(c, 'end').expect(200);
    expect(await card()).toEqual([]);
  });

  // ---- M7.3: recordings ----

  /** A minimal MP4: `ftyp`, media data, then `moov` with a movie header of `seconds`. */
  const mp4 = (seconds: number) => {
    const box = (type: string, body: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(8 + body.length, 0);
      head.write(type, 4, 'latin1');
      return Buffer.concat([head, body]);
    };
    const mvhd = Buffer.alloc(20);
    mvhd.writeUInt32BE(600, 12);
    mvhd.writeUInt32BE(600 * seconds, 16);
    return Buffer.concat([
      box('ftyp', Buffer.from('isom0000')),
      box('mdat', Buffer.alloc(4096)),
      box('moov', box('mvhd', mvhd)),
    ]);
  };
  const record = (c: Class, headers = c.teacher.headers) =>
    http.post(`${c.url}/recordings`).set(headers);
  const recordNow = async (c: Class) =>
    (await record(c).expect(201)).body.data as LiveRecordingTicket;
  const sendTo = (ticket: LiveRecordingTicket, offset: number, bytes: Buffer) =>
    http
      .put(ticket.uploadUrl)
      .set('Upload-Offset', String(offset))
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
  const finish = (c: Class, ticket: LiveRecordingTicket, sizeBytes: number) =>
    http.post(`${c.url}/recordings/${ticket.id}/finish`).set(c.teacher.headers).send({ sizeBytes });
  const detail = async (c: Class) =>
    (await http.get(c.url).set(c.teacher.headers).expect(200)).body.data as LiveDetail;
  const unitOf = async (c: Class) =>
    (
      (await http.get(`${api}/courses/${c.course.id}`).set(c.teacher.headers).expect(200)).body
        .data as CourseDetail
    ).units[0].lessons;

  it('keeps recordings sent as the class goes in one hidden lesson after it', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    // The class comes first, so the recording goes between it and the lesson.
    const unitId = (
      (await http.get(`${api}/courses/${c.course.id}`).set(c.teacher.headers)).body
        .data as CourseDetail
    ).units[0].id;
    await http
      .put(`${api}/courses/${c.course.id}/outline`)
      .set(c.teacher.headers)
      .send({ units: [{ id: unitId, lessonIds: [c.id, c.lesson.id] }] })
      .expect(200);
    expect((await record(c).expect(409)).body.code).toBe('LIVE_NOT_OPEN');
    await host(c, 'start').expect(200);
    await host(c, 'join').expect(200);
    const teacher = () =>
      [...rooms.rooms.get(`live-${c.id}`)!.values()].find((p) => p.host)!.recording;

    const first = await recordNow(c);
    expect(first.maxBytes).toBe(4 * 1024 ** 3);
    expect(teacher()).toBe(true);
    const video = mp4(90);
    await sendTo(first, 0, video.subarray(0, 1000));
    expect(await detail(c)).toMatchObject({ recordingNow: true, recording: null });
    const early = await finish(c, first, video.length).expect(409);
    expect(early.body).toMatchObject({ code: 'UPLOAD_INCOMPLETE', receivedBytes: 1000 });
    await sendTo(first, 1000, video.subarray(1000));
    const kept = (await finish(c, first, video.length).expect(200)).body.data as LiveDetail;
    expect(kept).toMatchObject({
      recordingNow: false,
      recording: { title: 'تسجيل: Revision', parts: 1, durationSeconds: 90, hidden: true },
    });
    expect(teacher()).toBe(false);
    const items = await unitOf(c);
    expect(items.map((l) => l.id)).toEqual([c.id, kept.recording!.lessonId, c.lesson.id]);
    expect(items[1]).toMatchObject({ kind: 'LESSON', visibility: 'HIDDEN' });
    expect(items[1].media).toEqual([
      expect.objectContaining({ kind: 'VIDEO', status: 'READY', sizeBytes: video.length }),
    ]);

    // Started again: another part of the same lesson, even when its end arrives after the class.
    const second = await recordNow(c);
    await sendTo(second, 0, mp4(30));
    await host(c, 'end').expect(200);
    await finish(c, second, mp4(30).length).expect(200);
    // Asked twice, it is kept once.
    await finish(c, second, mp4(30).length).expect(200);
    expect((await detail(c)).recording).toMatchObject({ parts: 2, durationSeconds: 120 });

    const seen = (
      (await http.get(`${learn(c.teacher.slug)}/lessons/${c.lesson.id}`).set(pupil.headers)).body
        .data as LearnLesson
    ).outline[0].lessons;
    expect(seen.map((l) => l.id)).not.toContain(kept.recording!.lessonId);
  });

  it('keeps what arrived of a recording whose page was closed', async () => {
    const c = await liveClass();
    await host(c, 'start').expect(200);
    await host(c, 'join').expect(200);
    const ticket = await recordNow(c);
    await sendTo(ticket, 0, mp4(50));
    await watch().run(later(1));
    await watch().run(later(9));
    expect(await detail(c)).toMatchObject({ recordingNow: true, recording: null });
    await watch().run(later(12));
    expect(await detail(c)).toMatchObject({
      recordingNow: false,
      recording: { parts: 1, durationSeconds: 50 },
    });

    // Nothing arrived: nothing is kept, and the teacher's next one takes its place.
    const empty = await recordNow(c);
    const next = await recordNow(c);
    await finish(c, empty, 0).expect(200);
    await sendTo(next, 0, mp4(20));
    await finish(c, next, mp4(20).length).expect(200);
    expect((await detail(c)).recording).toMatchObject({ parts: 2, durationSeconds: 70 });
    const { rows } = await owner.pool.query(
      `select count(*)::int as n from media_assets
       where workspace_id = $1 and deleted_at is null and status <> 'READY'`,
      [c.teacher.workspaceId],
    );
    expect(rows[0].n).toBe(0);
  });

  it('drops a recording whose class was deleted, and starts a new lesson for a deleted one', async () => {
    const c = await liveClass();
    await host(c, 'start').expect(200);
    const one = await recordNow(c);
    await sendTo(one, 0, mp4(40));
    const made = (await finish(c, one, mp4(40).length).expect(200)).body.data as LiveDetail;
    await http
      .delete(`${api}/lessons/${made.recording!.lessonId}`)
      .set(c.teacher.headers)
      .expect(200);
    expect((await detail(c)).recording).toBeNull();
    const two = await recordNow(c);
    await sendTo(two, 0, mp4(40));
    await finish(c, two, mp4(40).length).expect(200);
    expect((await detail(c)).recording).toMatchObject({ parts: 1 });

    const three = await recordNow(c);
    await sendTo(three, 0, mp4(40));
    await http.delete(`${api}/lessons/${c.id}`).set(c.teacher.headers).expect(200);
    await watch().run(later(1));
    await watch().run(later(20));
    const { rows } = await owner.pool.query(
      `select a.deleted_at is not null as gone from live_recordings r
       join media_assets a on a.id = r.media_asset_id where r.id = $1 and r.finished_at is not null`,
      [three.id],
    );
    expect(rows).toEqual([{ gone: true }]);
  });

  it('lets a helper with the live permission give and record the class, not edit it', async () => {
    const c = await liveClass();
    const helper = async (permissions: string[]) => {
      const user = await signUp('STUDENT');
      await owner.pool.query(
        `insert into workspace_members (workspace_id, user_id, extra_permissions) values ($1, $2, $3)`,
        [c.teacher.workspaceId, user.userId, permissions],
      );
      return as(user.token, c.teacher.workspaceId);
    };
    const [viewer, giver] = [
      await helper(['content.course.view']),
      await helper(['content.course.view', 'live.session.manage']),
    ];
    await http.post(`${c.url}/start`).set(viewer).expect(403);
    await http.post(`${c.url}/start`).set(giver).expect(200);
    await http.post(`${c.url}/join`).set(giver).expect(200);
    await http
      .patch(c.url)
      .set(giver)
      .send({ version: 2, title: 'Other', description: '', startsAt: null, durationMinutes: 60 })
      .expect(403);
    await record(c, viewer).expect(403);
    await record(c, giver).expect(201);
    // One recording at a time.
    expect((await record(c).expect(409)).body.code).toBe('LIVE_RECORDING_ON');
  });

  it('refuses to record with no storage left, and tells students a class is recorded', async () => {
    const c = await liveClass();
    const pupil = await student(c);
    const saved = (await set(c, { version: 2, startsAt: await startOf(c), record: true })).body
      .data as LiveDetail;
    expect(saved.record).toBe(true);
    expect((await http.get(seat(c)).set(pupil.headers).expect(200)).body.data.record).toBe(true);
    await host(c, 'start').expect(200);
    await owner.pool.query(
      `insert into media_assets (workspace_id, kind, status, provider, provider_ref, file_name, content_type, size_bytes, created_by_user_id)
       values ($1, 'VIDEO', 'READY', 'LOCAL', 'x', 'big.mp4', 'video/mp4', $2, $3)`,
      [c.teacher.workspaceId, 100 * 1024 ** 3 - 1024, pupil.userId],
    );
    expect((await record(c).expect(409)).body.code).toBe('STORAGE_LIMIT_REACHED');
  });

  it('goes with its course item when deleted', async () => {
    const c = await liveClass();
    await http.delete(`${api}/lessons/${c.id}`).set(c.teacher.headers).expect(200);
    const { rows } = await owner.pool.query(`select 1 from live_classes where lesson_id = $1`, [
      c.id,
    ]);
    expect(rows).toHaveLength(0);
    await http.get(c.url).set(c.teacher.headers).expect(404);
  });
});
