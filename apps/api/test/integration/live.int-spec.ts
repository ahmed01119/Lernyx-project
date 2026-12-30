import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CourseDetail, LearnLesson, LiveDetail, PublicCourse, StudentLive } from '@edu/shared';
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
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mediaDir = mkdtempSync(join(tmpdir(), 'lx-live-'));

// Live classes over HTTP (M7.1, D108): settings, opening and ending, who may join and speak, and
// the class in the outline. The meeting server is a stand-in that remembers who is in each room.

/** People "enter" a room as soon as they get a ticket. */
class FakeRooms implements LiveRooms {
  readonly ready = true;
  down = false;
  readonly rooms = new Map<string, Map<string, Seat & { hand: boolean; speaker: boolean }>>();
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
  ticket(name: string, seat: Seat) {
    this.rooms.get(name)?.set(seat.identity, { ...seat, hand: false, speaker: seat.host });
    return Promise.resolve({ url: 'wss://live.test', token: `${name}/${seat.identity}` });
  }
  async setSpeaker(name: string, identity: string, allowed: boolean) {
    const person = (await this.room(name))?.get(identity);
    if (!person || person.host) return false;
    Object.assign(person, { speaker: allowed, hand: false });
    return true;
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
