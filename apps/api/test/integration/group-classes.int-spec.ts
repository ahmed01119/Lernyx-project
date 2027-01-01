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
import type {
  ComingUpItem,
  GroupDetail,
  GroupLiveDetail,
  LiveAttendance,
  MyGroup,
  NotificationPage,
  StudentGroupLive,
} from '@edu/shared';
import { AppError } from '../../src/common/errors/app-error.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AuditLogWriter } from '../../src/modules/admin/infrastructure/audit-log.writer.js';
import { GroupClassWatch } from '../../src/modules/centers/application/group-class-watch.js';
import { GroupClassRepository } from '../../src/modules/centers/infrastructure/group-class.repository.js';
import {
  LIVE_ROOMS,
  type LiveRooms,
  type RoomPerson,
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';
import { Notifier } from '../../src/modules/notifications/application/notifier.js';

// Center groups' sessions given online (M7.4, D110): who opens and joins them, attendance, the
// worker's reminders and closing, and sessions that keep their place when the timetable changes.
// The meeting server is a stand-in that remembers who is in each room.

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
  id: `gclass-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('group sessions online', () => {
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

  async function signUp(accountType: 'STUDENT' | 'TEACHER' = 'STUDENT') {
    const n = ++counter;
    const email = `gclass-${n}@example.com`;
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
        slug: `gclass-nour-${counter}`,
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

  const MIN = 60_000;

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

  /** Moves the group's next session to start in `minutes`, for an hour. */
  async function soon(groupId: string, minutes: number, length = 60) {
    const res = await owner.pool.query<{ id: string }>(
      `update group_sessions set starts_at = now() + make_interval(mins => $2),
         ends_at = now() + make_interval(mins => $2 + $3)
       where id = (select id from group_sessions where group_id = $1 and live_opened_at is null
                   and starts_at > now() order by starts_at limit 1)
       returning id`,
      [groupId, minutes, length],
    );
    return res.rows[0].id;
  }

  const at = (id: string) => `/api/v1/workspace/group-sessions/${id}`;
  const post = (path: string, as: ReturnType<typeof auth>) => http.post(path).set(as).send({});
  const start = async (id: string, as: ReturnType<typeof auth>) =>
    (await post(`${at(id)}/start`, as).expect(200)).body.data as GroupLiveDetail;
  const page = async (room: string, token: string) =>
    (await http.get(room).set(auth(token)).expect(200)).body.data as StudentGroupLive;
  const notices = async (token: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(auth(token)).expect(200))
        .body as NotificationPage
    ).data.filter((n) => n.kind.startsWith('LIVE_'));

  const watch = (now?: Date) =>
    new GroupClassWatch(
      app.get(DatabaseService),
      app.get(GroupClassRepository, { strict: false }),
      app.get(Notifier, { strict: false }),
      app.get(AuditLogWriter, { strict: false }),
      rooms,
    ).run(now);

  it('is opened by the group teacher and joined by its students only', async () => {
    const c = await classOf();
    const id = await soon(c.group.id, 20);
    const other = await signUp();

    // Seen by its teacher and those who see every group; another teacher does not know of it.
    const seen = await http.get(at(id)).set(c.a.as).expect(200);
    expect(seen.body.data).toMatchObject({
      state: 'SCHEDULED',
      canHost: true,
      durationMinutes: 60,
    });
    await http.get(at(id)).set(c.b.as).expect(404);
    await post(`${at(id)}/start`, c.b.as).expect(404);
    await http.get(c.room).set(auth(other.token)).expect(404);
    await http.get(c.room).set(auth(c.b.token)).expect(404);

    const before = await page(c.room, c.student.token);
    expect(before.session).toMatchObject({ id, state: 'SCHEDULED', canJoin: false });
    const early = await post(`${c.room}/${id}/join`, auth(c.student.token)).expect(409);
    expect(early.body.code).toBe('LIVE_NOT_OPEN');

    // The preset teacher role has no `live.session.manage`: teaching the group is enough.
    expect(await start(id, c.a.as)).toMatchObject({ state: 'LIVE' });
    expect((await start(id, c.center.as)).state).toBe('LIVE');
    await post(`${at(id)}/join`, c.a.as).expect(200);
    const open = await page(c.room, c.student.token);
    expect(open.session).toMatchObject({ id, state: 'LIVE', canJoin: true });
    await post(`${c.room}/${id}/join`, auth(c.student.token)).expect(200);
    await post(`${c.room}/${id}/join`, auth(other.token)).expect(404);
    const inRoom = [...rooms.rooms.get(`live-${id}`)!.values()];
    expect(inRoom.map((p) => p.host)).toEqual([true, false]);

    // A raised hand, and the teacher lets them speak.
    await http
      .put(`${c.room}/${id}/hand`)
      .set(auth(c.student.token))
      .send({ up: true })
      .expect(204);
    await http
      .put(`${at(id)}/students/${inRoom[1].identity}/mic`)
      .set(c.a.as)
      .send({ allowed: true })
      .expect(204);
    expect(inRoom[1]).toMatchObject({ speaker: true, hand: false });

    // Told once, with a link to the group's room; "My groups" and "coming up" show it open.
    const told = await notices(c.student.token);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      kind: 'LIVE_STARTED',
      params: { title: c.group.name },
      link: `/t/${c.slug}/g/${c.group.id}`,
    });
    const mine = await http.get('/api/v1/learn/groups').set(auth(c.student.token)).expect(200);
    expect((mine.body.data as MyGroup[])[0].liveNow).toBe(true);
    const coming = await http.get('/api/v1/learn/coming-up').set(auth(c.student.token)).expect(200);
    expect((coming.body.data as ComingUpItem[])[0]).toMatchObject({
      kind: 'LIVE_NOW',
      target: { kind: 'GROUP', id: c.group.id },
      item: null,
    });

    const ended = (await post(`${at(id)}/end`, c.a.as).expect(200)).body.data as GroupLiveDetail;
    expect(ended.state).toBe('ENDED');
    expect(rooms.rooms.has(`live-${id}`)).toBe(false);
    await post(`${c.room}/${id}/join`, auth(c.student.token)).expect(409);
    // Opened again after a mistake: nobody is called twice.
    await start(id, c.a.as);
    expect(await notices(c.student.token)).toHaveLength(1);
  });

  it('gives a member who sees every group the class only with the live permission', async () => {
    const c = await classOf();
    const id = await soon(c.group.id, 10);
    // The second teacher sees every group, but may not give live classes.
    const grant = (permission: string) =>
      owner.pool.query(
        `update workspace_roles set permissions = array_append(permissions, $2)
         where workspace_id = $1 and preset_key = 'TEACHER'`,
        [c.center.workspaceId, permission],
      );
    await grant('centers.group.view_all');
    await app.get(RedisService).client.flushall();
    const seen = await http.get(at(id)).set(c.b.as).expect(200);
    expect(seen.body.data.canHost).toBe(false);
    await post(`${at(id)}/start`, c.b.as).expect(403);
    await grant('live.session.manage');
    await app.get(RedisService).client.flushall();
    await start(id, c.b.as);
  });

  it('opens around its time only, and not for a group that meets in person', async () => {
    const c = await classOf();
    const far = await soon(c.group.id, 90);
    const early = await post(`${at(far)}/start`, c.a.as).expect(409);
    expect(early.body.code).toBe('LIVE_TOO_EARLY');
    await owner.pool.query(
      `update group_sessions set starts_at = now() - interval '3 hours',
         ends_at = now() - interval '61 minutes' where id = $1`,
      [far],
    );
    const late = await post(`${at(far)}/start`, c.a.as).expect(409);
    expect(late.body.code).toBe('LIVE_TOO_LATE');

    const p = await classOf('IN_PERSON');
    const id = await soon(p.group.id, 10);
    await post(`${at(id)}/start`, p.a.as).expect(404);
    await http.get(p.room).set(auth(p.student.token)).expect(404);
  });

  it('a group that meets both ways is online once its teacher opens the room', async () => {
    const c = await classOf('BOTH');
    const id = await soon(c.group.id, 10);
    expect(await watch()).toBe(0);
    expect(await notices(c.student.token)).toHaveLength(0);
    const kinds = async () =>
      (
        (await http.get('/api/v1/learn/coming-up').set(auth(c.student.token)).expect(200)).body
          .data as ComingUpItem[]
      ).map((i) => i.kind);
    expect(await kinds()).toEqual([]);
    await start(id, c.a.as);
    expect(await kinds()).toEqual(['LIVE_NOW']);
    expect((await notices(c.student.token)).map((n) => n.kind)).toEqual(['LIVE_STARTED']);
  });

  it('notes who came, and the students of that time who did not', async () => {
    const c = await classOf();
    const id = await soon(c.group.id, 5);
    // Left before the session: not expected there. Joins the group after it: neither.
    const n = next();
    const gone = await enrol(c.center.as, c.group.id, {
      phone: phoneNo(n + 7000),
      fullName: 'Gone Before',
    }).expect(201);
    const place = (gone.body.data.students as { fullName: string; enrollmentId: string }[]).find(
      (s) => s.fullName === 'Gone Before',
    )!;
    await http
      .post(`/api/v1/workspace/enrollments/${place.enrollmentId}/withdraw`)
      .set(c.center.as)
      .send({ reason: 'OTHER' })
      .expect(200);
    await start(id, c.a.as);
    await post(`${at(id)}/join`, c.a.as).expect(200);
    await post(`${c.room}/${id}/join`, auth(c.student.token)).expect(200);
    await watch(new Date(Date.now() + 3 * MIN));

    const read = async (as: ReturnType<typeof auth>) =>
      (
        await http
          .get(`${at(id)}/attendance`)
          .set(as)
          .expect(200)
      ).body.data as LiveAttendance;
    const list = await read(c.a.as);
    expect(list.present).toHaveLength(1);
    expect(list.present[0]).toMatchObject({ minutes: 3, inRoom: true, holds: true });
    expect(list.absent).toEqual([
      expect.objectContaining({ name: 'No Account', noAccount: true, holds: true }),
    ]);
    await http
      .get(`${at(id)}/attendance`)
      .set(c.b.as)
      .expect(404);

    await post(`${at(id)}/end`, c.a.as).expect(200);
    await owner.pool.query(
      `update group_sessions set starts_at = now() - interval '70 minutes',
         ends_at = now() - interval '10 minutes' where id = $1`,
      [id],
    );
    const after = await groupDetail(c.a.as, c.group.id);
    expect(after.recentOnline.map((s) => s.id)).toEqual([id]);
    expect(after.upcoming.map((s) => s.id)).not.toContain(id);
  });

  it('reminds once, and ends a session left open', async () => {
    const c = await classOf();
    const id = await soon(c.group.id, 25);
    await watch();
    await watch();
    expect((await notices(c.student.token)).map((n) => n.kind)).toEqual(['LIVE_SOON']);

    await start(id, c.a.as);
    // The meeting server does not answer: nothing is concluded.
    rooms.down = true;
    await watch(new Date(Date.now() + 40 * MIN));
    rooms.down = false;
    expect((await http.get(at(id)).set(c.a.as)).body.data.state).toBe('LIVE');
    await watch(new Date(Date.now() + 31 * MIN));
    expect((await http.get(at(id)).set(c.a.as)).body.data.state).toBe('ENDED');
    expect(rooms.rooms.has(`live-${id}`)).toBe(false);
  });

  it('keeps sessions that stay the same, and one already open, when the timetable changes', async () => {
    const c = await classOf();
    const first = await groupDetail(c.center.as, c.group.id);
    const ids = first.upcoming.map((s) => s.id);
    // A second weekly time: the old sessions keep their ids.
    const more = await setSlots(c.center.as, c.group.id, [slot(), slot({ weekday: 2 })]);
    const all = more.upcoming.map((s) => s.id);
    expect(ids.filter((i) => all.includes(i)).length).toBeGreaterThanOrEqual(4);
    expect(more.remainingSessions).toBeGreaterThan(first.remainingSessions);
    const orphans = await owner.pool.query(
      `select 1 from group_sessions where group_id = $1 and starts_at > now() and slot_id is null`,
      [c.group.id],
    );
    expect(orphans.rowCount).toBe(0);

    // Opened early, then its time is taken off the timetable, then the group is archived.
    const id = await soon(c.group.id, 30);
    await start(id, c.a.as);
    const changed = await setSlots(c.center.as, c.group.id, [slot({ weekday: 3 })]);
    expect(changed.upcoming[0]).toMatchObject({ id, live: true });
    expect((await page(c.room, c.student.token)).session).toMatchObject({ id, state: 'LIVE' });
    const archived = await http
      .post(`/api/v1/workspace/groups/${c.group.id}/archive`)
      .set(c.center.as)
      .expect(200);
    expect(archived.body.data.upcoming.map((s: { id: string }) => s.id)).toEqual([id]);
    await http.get(c.room).set(auth(c.student.token)).expect(404);
    await post(`${at(id)}/end`, c.a.as).expect(200);
    const again = await post(`${at(id)}/start`, c.a.as).expect(409);
    expect(again.body.code).toBe('GROUP_ARCHIVED');
  });
});
