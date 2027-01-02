import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { createPlatformAdmin } from '../../src/cli/admin-create.js';
import { MAIL_SENDER } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { totpCode, totpStep } from '../../src/modules/identity/domain/totp.js';
import { connect, type TestDatabase } from './database-helpers.js';
import type { DaySessions, NotificationItem, Timetable } from '@edu/shared';
import type { GroupDetail, MyGroup } from '@edu/shared';
import { AppError } from '../../src/common/errors/app-error.js';
import {
  LIVE_ROOMS,
  type LiveRooms,
  type RoomPerson,
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';

// Cancelled sessions, make-ups and added ones (M5.7): a cancelled session is kept when the slots
// change and frees its room and teacher; make-ups are refused on a clash; a branch's day may be
// cancelled at once; the group's students, their parents and its teacher are told.

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const next = () => ++counter;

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

const device = (n: number) => ({
  id: `change-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('session changes', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const otp: OtpMessage[] = [];
  const rooms = new FakeRooms();
  let appDb: TestDatabase;
  let owner: TestDatabase;
  let admin: { token: string };
  let gradeLevelId: string;
  let subjectId: string;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: ENCRYPTION_KEY,
      COOKIE_SECURE: 'false',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue({ send: (m: OtpMessage) => (otp.push(m), Promise.resolve()) })
      .overrideProvider(LIVE_ROOMS)
      .useValue(rooms)
      .overrideProvider(MAIL_SENDER)
      .useValue({ send: () => Promise.resolve() })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    appDb = connect(inject('appDatabaseUrl'));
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
    await appDb.pool.end();
    await owner.pool.end();
  });

  beforeEach(async () => {
    rooms.down = false;
    await app.get(RedisService).client.flushall();
    // Rate limits were cleared; the admin's TOTP session is per test.
    const user = await signUp();
    const { secret } = await createPlatformAdmin(appDb.db, user.email, ENCRYPTION_KEY);
    await http
      .post('/api/v1/admin/session/verify')
      .set(auth(user.token))
      .send({ code: totpCode(secret, totpStep(Date.now())) })
      .expect(200);
    admin = user;
  });

  const auth = (token: string, workspaceId?: string) => ({
    Authorization: `Bearer ${token}`,
    ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {}),
  });

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT' = 'STUDENT') {
    const n = ++counter;
    const email = `changes-${n}@example.com`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `Person ${n}`,
        identifier: email,
        password: PASSWORD,
        locale: 'en',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.findLast((m) => m.destination === email)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return { email, token: verified.body.data.accessToken as string };
  }

  async function approve(workspaceId: string) {
    await http
      .post(`/api/v1/admin/workspaces/${workspaceId}/approve`)
      .set(auth(admin.token))
      .send({})
      .expect(200);
  }

  /** An approved center, through the real application and review. */
  async function approvedCenter() {
    const user = await signUp('TEACHER');
    const res = await http
      .post('/api/v1/center-application')
      .set(auth(user.token))
      .send({
        workspaceName: `Nour center ${counter}`,
        slug: `changes-nour-${counter}`,
        phone: '01012345678',
        governorate: 'GIZA',
      })
      .expect(201);
    const workspaceId = res.body.data.workspace.id as string;
    await approve(workspaceId);
    return { user, workspaceId, as: auth(user.token, workspaceId) };
  }

  /** Invites `teacher` to the center and accepts; returns their member id. */
  async function branchWithRooms(as: ReturnType<typeof auth>) {
    const branch = await http
      .post('/api/v1/workspace/branches')
      .set(as)
      .send({ name: `Dokki ${counter}`, governorate: 'GIZA' })
      .expect(201);
    const id = branch.body.data.id as string;
    await http
      .post(`/api/v1/workspace/branches/${id}/rooms`)
      .set(as)
      .send({ name: 'A', seats: 10 })
      .expect(201);
    const full = await http
      .post(`/api/v1/workspace/branches/${id}/rooms`)
      .set(as)
      .send({ name: 'B', seats: 40 })
      .expect(201);
    const [small, large] = full.body.data.roomList as { id: string }[];
    return { branchId: id, small: small.id, large: large.id };
  }

  async function teacherUserId(as: ReturnType<typeof auth>, email: string) {
    const list = await http.get('/api/v1/workspace/teachers').set(as).expect(200);
    return list.body.data.teachers.find((t: { email: string }) => t.email === email)
      .userId as string;
  }

  const group = (over: Record<string, unknown>) => ({
    name: `Physics ${++counter}`,
    subjectId,
    gradeLevelId,
    capacity: 20,
    mode: 'IN_PERSON',
    paymentType: 'MONTHLY',
    pricePiasters: 30000,
    ...over,
  });

  /** Saturday 16:00 for 90 minutes, unless told otherwise. */
  const slot = (over: Record<string, unknown> = {}) => ({
    weekday: 6,
    startMinute: 960,
    durationMinutes: 90,
    ...over,
  });

  /** A center with a branch, two rooms (10 and 40 seats) and two teachers. */
  async function setUp() {
    const center = await approvedCenter();
    const places = await branchWithRooms(center.as);
    const a = await signUp('TEACHER');
    const b = await signUp('TEACHER');
    await joinAsTeacher(center, a);
    await joinAsTeacher(center, b);
    return {
      center,
      ...places,
      a: {
        ...a,
        id: await teacherUserId(center.as, a.email),
        as: auth(a.token, center.workspaceId),
      },
      b: {
        ...b,
        id: await teacherUserId(center.as, b.email),
        as: auth(b.token, center.workspaceId),
      },
    };
  }

  async function newGroup(as: ReturnType<typeof auth>, body: Record<string, unknown>) {
    const res = await http.post('/api/v1/workspace/groups').set(as).send(body).expect(201);
    return res.body.data as { id: string; name: string };
  }

  async function joinAsTeacher(
    center: { workspaceId: string; as: ReturnType<typeof auth> },
    teacher: { email: string; token: string },
  ) {
    await http
      .post('/api/v1/workspace/teachers')
      .set(center.as)
      .send({ email: teacher.email, subjectIds: [subjectId], gradeLevelIds: [gradeLevelId] })
      .expect(201);
    const mine = await http.get('/api/v1/me/invitations').set(auth(teacher.token)).expect(200);
    const invitation = mine.body.data.find(
      (i: { workspace: { id: string } }) => i.workspace.id === center.workspaceId,
    );
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(auth(teacher.token))
      .expect(200);
    const list = await http.get('/api/v1/workspace/teachers').set(center.as).expect(200);
    return list.body.data.teachers.find(
      (t: { email: string; status: string }) => t.email === teacher.email && t.status === 'ACTIVE',
    ).memberId as string;
  }

  // Other test files share the database: phones carry this run's digits.
  const base = 10_000_000 + (Date.now() % 40_000_000);
  const phoneNo = (n: number) =>
    `010${String(base + n * 97)
      .padStart(8, '0')
      .slice(-8)}`;
  const e164 = (local: string) => `+2${local}`;

  /** A student who signed up with a phone and confirmed it. */
  async function phoneStudent(phone: string, fullName: string) {
    const n = ++counter;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName,
        identifier: phone,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType: 'STUDENT',
        device: device(n),
      })
      .expect(201);
    const code = otp.findLast((m) => m.destination === e164(phone))!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return { token: verified.body.data.accessToken as string };
  }

  const enrol = (as: ReturnType<typeof auth>, groupId: string, body: object) =>
    http.post(`/api/v1/workspace/groups/${groupId}/students`).set(as).send(body);

  /** An online (or other) group taught by `a`, with a student holding an account and one without. */
  async function classOf(mode: 'ONLINE' | 'BOTH' | 'IN_PERSON' = 'ONLINE') {
    const s = await setUp();
    const g = await newGroup(
      s.center.as,
      group({
        teacherUserId: s.a.id,
        branchId: s.branchId,
        mode,
        ...(mode === 'ONLINE' ? {} : { roomId: s.large }),
      }),
    );
    const n = next();
    const student = await phoneStudent(phoneNo(n), `Salma ${n}`);
    await enrol(s.center.as, g.id, { phone: phoneNo(n) }).expect(201);
    await enrol(s.center.as, g.id, { phone: phoneNo(n + 5000), fullName: 'No Account' }).expect(
      201,
    );
    await setSlots(s.center.as, g.id, [slot()]);
    const { slug } = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        s.center.workspaceId,
      ])
    ).rows[0];
    return { ...s, group: g, student, room: `/api/v1/learn/t/${slug}/groups/${g.id}/live`, slug };
  }

  async function setSlots(as: ReturnType<typeof auth>, id: string, slots: object[]) {
    const res = await http
      .put(`/api/v1/workspace/groups/${id}/slots`)
      .set(as)
      .send({ slots })
      .expect(200);
    return res.body.data as GroupDetail;
  }

  const groupDetail = async (as: ReturnType<typeof auth>, id: string) =>
    (await http.get(`/api/v1/workspace/groups/${id}`).set(as).expect(200)).body.data as GroupDetail;

  const at = (id: string) => `/api/v1/workspace/group-sessions/${id}`;
  /**
   * Moves the group's last session of the year to start `minutes` from now (before now when
   * negative). The last one is never one moved before, which are all near now.
   */
  async function sessionAt(groupId: string, minutes: number, length = 60) {
    const res = await owner.pool.query<{ id: string }>(
      `update group_sessions set starts_at = now() + make_interval(mins => $2),
         ends_at = now() + make_interval(mins => $2 + $3)
       where id = (select id from group_sessions where group_id = $1
                   order by starts_at desc limit 1)
       returning id`,
      [groupId, minutes, length],
    );
    return res.rows[0].id;
  }

  const notices = async (token: string, kind: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(auth(token)).expect(200)).body
        .data as NotificationItem[]
    ).filter((n) => n.kind === kind);

  async function linkParent(studentToken: string) {
    const parent = await signUp('PARENT');
    const code = (
      await http.post('/api/v1/family/parents/code').set(auth(studentToken)).expect(201)
    ).body.data.code as string;
    await http.post('/api/v1/family/children').set(auth(parent.token)).send({ code }).expect(201);
    return parent;
  }

  const sessionsAt = async (groupId: string, startsAt: string) =>
    (
      await owner.pool.query<{ id: string; cancelled: boolean }>(
        `select id, cancelled_at is not null as cancelled from group_sessions
         where group_id = $1 and starts_at = $2`,
        [groupId, startsAt],
      )
    ).rows;

  /** A Cairo day `days` from now, as YYYY-MM-DD. */
  const cairoDayAhead = (days: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
      new Date(Date.now() + days * 86_400_000),
    );

  const cancel = (id: string, as: ReturnType<typeof auth>, reason?: string) =>
    http
      .post(`${at(id)}/cancel`)
      .set(as)
      .send(reason ? { reason } : {});

  const addSession = (as: ReturnType<typeof auth>, groupId: string, body: object) =>
    http.post(`/api/v1/workspace/groups/${groupId}/sessions`).set(as).send(body);

  it('cancels a session: kept when the slots change, its room freed, and everyone told', async () => {
    const c = await classOf('IN_PERSON');
    const parent = await linkParent(c.student.token);
    const next = (await groupDetail(c.center.as, c.group.id)).upcoming[0];

    // A teacher of the center does not manage the timetable.
    await cancel(next.id, c.a.as).expect(403);
    const after = (await cancel(next.id, c.center.as, 'Teacher is ill').expect(200)).body
      .data as GroupDetail;
    expect(after.upcoming.find((s) => s.id === next.id)).toMatchObject({
      cancelled: { reason: 'Teacher is ill', by: expect.any(String) },
      makeup: null,
      kind: 'REGULAR',
      untold: 1,
    });
    await cancel(next.id, c.center.as).expect(409);
    expect(
      (
        await http
          .get(`${at(next.id)}/roll`)
          .set(c.center.as)
          .expect(409)
      ).body.code,
    ).toBe('SESSION_CANCELLED');

    // Told: the student, the parent, and the teacher (not on their phone: a workspace link).
    const hers = await notices(c.student.token, 'SESSION_CANCELLED');
    expect(hers).toHaveLength(1);
    expect(hers[0]).toMatchObject({
      params: { group: c.group.name, at: next.startsAt, reason: 'Teacher is ill' },
      link: '/learn',
    });
    expect(await notices(parent.token, 'SESSION_CANCELLED')).toEqual([
      expect.objectContaining({ link: expect.stringMatching(/^\/family\//) }),
    ]);
    expect(await notices(c.a.token, 'SESSION_CANCELLED')).toEqual([
      expect.objectContaining({
        link: expect.stringMatching(new RegExp(`/groups/${c.group.id}$`)),
      }),
    ]);

    // The slots saved again do not make it again.
    await setSlots(c.center.as, c.group.id, [slot()]);
    expect(await sessionsAt(c.group.id, next.startsAt)).toEqual([{ id: next.id, cancelled: true }]);
    expect((await groupDetail(c.center.as, c.group.id)).nextSessionAt).not.toBe(next.startsAt);

    // Its room is free: another group takes it at that time; then it cannot come back.
    const other = await newGroup(
      c.center.as,
      group({ teacherUserId: c.b.id, branchId: c.branchId, roomId: c.large }),
    );
    const when = new Date(next.startsAt);
    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(when);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(when);
    const [h, m] = cairo.split(':').map(Number);
    await addSession(c.center.as, other.id, {
      date,
      startMinute: h * 60 + m,
      durationMinutes: 90,
    }).expect(201);
    const refused = await http
      .post(`${at(next.id)}/restore`)
      .set(c.center.as)
      .expect(409);
    expect(refused.body).toMatchObject({ code: 'SCHEDULE_CONFLICT', kind: 'ROOM' });

    // A session already begun is not cancelled.
    const begun = await sessionAt(c.group.id, -10);
    expect((await cancel(begun, c.center.as).expect(409)).body.code).toBe('SESSION_STARTED');
  });

  it('sets a make-up in place of a cancelled session, and refuses a clash', async () => {
    const c = await classOf('IN_PERSON');
    const next = (await groupDetail(c.center.as, c.group.id)).upcoming[0];
    await cancel(next.id, c.center.as).expect(200);
    const date = cairoDayAhead(1);
    const makeup = { date, startMinute: 600, durationMinutes: 90, makeupForId: next.id };

    const detail = (await addSession(c.center.as, c.group.id, makeup).expect(201)).body
      .data as GroupDetail;
    const made = detail.upcoming.find((s) => s.kind === 'MAKEUP')!;
    expect(made).toMatchObject({
      makeupFor: { startsAt: next.startsAt },
      room: { id: c.large },
      cancelled: null,
    });
    expect(detail.upcoming.find((s) => s.id === next.id)?.makeup).toEqual({
      id: made.id,
      startsAt: made.startsAt,
    });
    expect((await addSession(c.center.as, c.group.id, makeup).expect(409)).body.code).toBe(
      'MAKEUP_EXISTS',
    );
    expect(
      (
        await http
          .post(`${at(next.id)}/restore`)
          .set(c.center.as)
          .expect(409)
      ).body.code,
    ).toBe('MAKEUP_EXISTS');
    expect(await notices(c.student.token, 'SESSION_MAKEUP')).toEqual([
      expect.objectContaining({
        params: expect.objectContaining({ at: made.startsAt, room: 'B' }),
      }),
    ]);

    // The same teacher is taken then, in another group.
    const taught = await newGroup(
      c.center.as,
      group({ teacherUserId: c.a.id, branchId: c.branchId, roomId: c.small }),
    );
    const clash = await addSession(c.center.as, taught.id, {
      date,
      startMinute: 630,
      durationMinutes: 60,
    }).expect(409);
    expect(clash.body).toMatchObject({
      code: 'SCHEDULE_CONFLICT',
      kind: 'TEACHER',
      groupName: c.group.name,
    });
    // Not in the past, nor another group's cancelled session.
    await addSession(c.center.as, c.group.id, {
      date: cairoDayAhead(-1),
      startMinute: 600,
      durationMinutes: 60,
    }).expect(400);
    await addSession(c.center.as, taught.id, { ...makeup, startMinute: 900 }).expect(400);

    // The slots saved again keep the make-up; the student sees both.
    await setSlots(c.center.as, c.group.id, [slot()]);
    expect(await sessionsAt(c.group.id, made.startsAt)).toEqual([
      { id: made.id, cancelled: false },
    ]);
    const mine = (await http.get('/api/v1/learn/groups').set(auth(c.student.token)).expect(200))
      .body.data as MyGroup[];
    expect(mine[0]).toMatchObject({
      nextKind: 'MAKEUP',
      nextSessionAt: made.startsAt,
      cancelled: [{ startsAt: next.startsAt, makeupAt: made.startsAt }],
    });
  });

  it("cancels a branch's day at once, each session told to its group", async () => {
    const c = await classOf('IN_PERSON');
    const next = (await groupDetail(c.center.as, c.group.id)).upcoming[0];
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
      new Date(next.startsAt),
    );
    const url = `/api/v1/workspace/branches/${c.branchId}/day`;
    const listed = (await http.get(url).query({ date }).set(c.center.as).expect(200)).body
      .data as DaySessions;
    expect(listed.sessions).toEqual([
      expect.objectContaining({ id: next.id, group: { id: c.group.id, name: c.group.name } }),
    ]);
    await http.post(`${url}/cancel`).set(c.a.as).send({ date }).expect(403);
    const done = await http
      .post(`${url}/cancel`)
      .set(c.center.as)
      .send({ date, reason: 'Public holiday' })
      .expect(200);
    expect(done.body.data).toEqual({ cancelled: 1 });
    expect(
      ((await http.get(url).query({ date }).set(c.center.as).expect(200)).body.data as DaySessions)
        .sessions,
    ).toEqual([]);
    expect(await notices(c.student.token, 'SESSION_CANCELLED')).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ reason: 'Public holiday' }) }),
    ]);
    const week = (
      await http
        .get('/api/v1/workspace/timetable')
        .query({ week: date })
        .set(c.center.as)
        .expect(200)
    ).body.data as Timetable;
    expect(week.entries.find((e) => e.sessionId === next.id)).toMatchObject({ cancelled: true });
  });
});
