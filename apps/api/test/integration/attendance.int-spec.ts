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
import {
  cairoToday,
  lastFullWeek,
  type ChildPage,
  type ChildWeek,
  type NotificationItem,
  type StudentPerformance,
} from '@edu/shared';
import type {
  BranchDoor,
  CardSheet,
  CheckInResult,
  DoorResult,
  GroupDetail,
  GroupList,
  MyGroup,
  GroupStudents,
  MyCards,
  SessionRoll,
} from '@edu/shared';
import { AppError } from '../../src/common/errors/app-error.js';
import { AttendanceCloser } from '../../src/modules/centers/application/attendance-closer.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { dataFile } from '../../src/modules/my-data/domain/data-file.js';
import { MyDataRepository } from '../../src/modules/my-data/infrastructure/my-data.repository.js';
import {
  LIVE_ROOMS,
  type LiveRooms,
  type RoomPerson,
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';

// Attendance at a center's sessions (M5.6a, D127): students' numbers and cards, marking by hand
// and by number, when marks may be made, the worker closing a session (online visits and
// absences), and a session with marks kept when the timetable changes.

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
  id: `attend-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('attendance', () => {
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
    const email = `attend-${n}@example.com`;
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
        slug: `attend-nour-${counter}`,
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
  const roll = async (id: string, as: ReturnType<typeof auth>) =>
    (
      await http
        .get(`${at(id)}/roll`)
        .set(as)
        .expect(200)
    ).body.data as SessionRoll;
  const checkIn = (id: string, as: ReturnType<typeof auth>, code: string) =>
    http
      .post(`${at(id)}/roll/check-in`)
      .set(as)
      .send({ code });
  const mark = (id: string, as: ReturnType<typeof auth>, studentId: string, status: string) =>
    http
      .put(`${at(id)}/roll/${studentId}`)
      .set(as)
      .send({ status });
  const students = async (as: ReturnType<typeof auth>, groupId: string) =>
    (await http.get(`/api/v1/workspace/groups/${groupId}/students`).set(as).expect(200)).body
      .data as GroupStudents;
  const close = () => app.get(AttendanceCloser, { strict: false }).run();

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

  /** The group's students joined it a month ago, so past sessions expect them. */
  const joinedLongAgo = (groupId: string) =>
    owner.pool.query(
      `update group_enrollments set started_at = now() - interval '30 days' where group_id = $1`,
      [groupId],
    );

  async function marks(sessionId: string) {
    return (
      await owner.pool.query<{ number: number; status: string; method: string }>(
        `select c.student_number as number, a.status, a.method
         from attendance_records a join center_students c on c.id = a.student_id
         where a.session_id = $1 order by c.student_number`,
        [sessionId],
      )
    ).rows;
  }

  it('numbers the students of each center from 1001 and prints their cards', async () => {
    const c = await classOf('IN_PERSON');
    const list = await students(c.center.as, c.group.id);
    expect(list.students.map((s) => s.number)).toEqual([1001, 1002]);

    // Another center numbers its own students.
    const other = await classOf('IN_PERSON');
    expect((await students(other.center.as, other.group.id)).students.map((s) => s.number)).toEqual(
      [1001, 1002],
    );

    const sheet = (
      await http.get(`/api/v1/workspace/groups/${c.group.id}/cards`).set(c.center.as).expect(200)
    ).body.data as CardSheet;
    expect(sheet.group).toBe(c.group.name);
    expect(sheet.cards.map((k) => k.number)).toEqual([1001, 1002]);
    expect(sheet.cards[0].code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    // A teacher of the center does not print cards.
    await http.get(`/api/v1/workspace/groups/${c.group.id}/cards`).set(c.a.as).expect(403);

    // A new card for a lost one: the number stays, the code changes.
    const first = sheet.cards[0];
    const renewed = (
      await http
        .post(`/api/v1/workspace/center-students/${first.studentId}/card`)
        .set(c.center.as)
        .expect(200)
    ).body.data as CardSheet;
    expect(renewed.cards[0]).toMatchObject({ number: 1001, studentId: first.studentId });
    expect(renewed.cards[0].code).not.toBe(first.code);

    // The student sees their card on their phone, in each center that has them.
    const mine = (
      await http.get('/api/v1/learn/center-cards').set(auth(c.student.token)).expect(200)
    ).body.data as MyCards;
    expect(mine.cards).toEqual([
      expect.objectContaining({ number: 1001, code: renewed.cards[0].code }),
    ]);
  });

  it('is taken by number at the door, on time or late, and by hand', async () => {
    const c = await classOf('IN_PERSON');
    const [salma, noAccount] = (await students(c.center.as, c.group.id)).students;

    // Not yet: more than an hour before the start.
    const later = await sessionAt(c.group.id, 90);
    const early = await roll(later, c.a.as);
    expect(early).toMatchObject({ state: 'SOON', canMark: false });
    expect((await mark(later, c.a.as, salma.studentId, 'PRESENT').expect(409)).body.code).toBe(
      'ATTENDANCE_NOT_OPEN',
    );

    // Begins in 5 minutes: on time. Typed again: nothing changes.
    const id = await sessionAt(c.group.id, 5);
    const onTime = (await checkIn(id, c.center.as, String(salma.number)).expect(200)).body
      .data as CheckInResult;
    expect(onTime).toMatchObject({
      already: false,
      row: { studentId: salma.studentId, status: 'PRESENT', method: 'NUMBER' },
    });
    expect((await checkIn(id, c.a.as, String(salma.number)).expect(200)).body.data.already).toBe(
      true,
    );

    // Unknown numbers, and a student of another group, are refused with their name.
    await checkIn(id, c.center.as, '999999').expect(404);
    const other = await newGroup(
      c.center.as,
      group({ teacherUserId: c.b.id, branchId: c.branchId, roomId: c.small }),
    );
    const stranger = await enrol(c.center.as, other.id, {
      phone: phoneNo(next() + 7000),
      fullName: 'Karim Other',
    }).expect(201);
    const strangerNo = (stranger.body.data as GroupStudents).students[0].number;
    const refused = await checkIn(id, c.center.as, String(strangerNo)).expect(409);
    expect(refused.body).toMatchObject({ code: 'STUDENT_NOT_IN_GROUP' });

    // By hand; cleared; marked again.
    expect(
      (await mark(id, c.a.as, noAccount.studentId, 'EXCUSED').expect(200)).body.data,
    ).toMatchObject({
      status: 'EXCUSED',
      method: 'HAND',
      noAccount: true,
    });
    await http
      .delete(`${at(id)}/roll/${noAccount.studentId}`)
      .set(c.a.as)
      .expect(204);
    const now = await roll(id, c.a.as);
    expect(now).toMatchObject({ state: 'OPEN', canMark: true });
    expect(now.counts).toMatchObject({ PRESENT: 1, EXCUSED: 0, unmarked: 1 });
    expect(now.rows.find((r) => r.studentId === salma.studentId)?.markedBy).toBeTruthy();

    // Twenty minutes in: late, by the card's code.
    await owner.pool.query(
      `update group_sessions set starts_at = now() - interval '20 minutes',
         ends_at = now() + interval '40 minutes' where id = $1`,
      [id],
    );
    const card = (
      await http
        .get(`/api/v1/workspace/center-students/${noAccount.studentId}/card`)
        .set(c.center.as)
        .expect(200)
    ).body.data as CardSheet;
    const late = (await checkIn(id, c.center.as, card.cards[0].code.toLowerCase()).expect(200)).body
      .data as CheckInResult;
    expect(late.row).toMatchObject({ status: 'LATE', method: 'CARD' });

    // A teacher who does not teach the group does not see it.
    await http
      .get(`${at(id)}/roll`)
      .set(c.b.as)
      .expect(404);
    await mark(id, c.b.as, salma.studentId, 'ABSENT').expect(404);
  });

  it('is changed after a day only by those who may edit it, and noted', async () => {
    const c = await classOf('IN_PERSON');
    const [salma] = (await students(c.center.as, c.group.id)).students;
    await joinedLongAgo(c.group.id);
    const id = await sessionAt(c.group.id, -3 * 24 * 60);
    await owner.pool.query(`update group_sessions set attendance_closed_at = now() where id = $1`, [
      id,
    ]);
    expect((await roll(id, c.a.as)).canMark).toBe(false);
    expect((await mark(id, c.a.as, salma.studentId, 'PRESENT').expect(403)).body.code).toBe(
      'ATTENDANCE_LOCKED',
    );
    // The owner holds every right, `centers.attendance.edit` too. The door is closed by now.
    await mark(id, c.center.as, salma.studentId, 'PRESENT').expect(200);
    await checkIn(id, c.center.as, String(salma.number)).expect(409);
    const noted = await owner.pool.query(
      `select count(*)::int n from audit_logs where action = 'centers.attendance.edit' and entity_id = $1`,
      [id],
    );
    expect(noted.rows[0].n).toBe(1);
  });

  it('closes an hour after the end: online visits are marks, the rest absent', async () => {
    const c = await classOf('BOTH');
    const [salma, noAccount] = (await students(c.center.as, c.group.id)).students;
    await joinedLongAgo(c.group.id);

    // Given online and ended: Salma came in 20 minutes late.
    const online = await sessionAt(c.group.id, -180, 60);
    const salmaUser = (
      await owner.pool.query<{ user_id: string }>(
        `select user_id from center_students where id = $1`,
        [salma.studentId],
      )
    ).rows[0].user_id;
    await owner.pool.query(
      `update group_sessions set live_started_at = starts_at, live_opened_at = starts_at,
         live_ended_at = ends_at where id = $1`,
      [online],
    );
    await owner.pool.query(
      `insert into group_session_visits (session_id, connection, workspace_id, user_id, joined_at, last_seen_at)
       select id, 'v1', workspace_id, $2, starts_at + interval '20 minutes', ends_at
       from group_sessions where id = $1`,
      [online, salmaUser],
    );

    // In person, one marked by hand; another whose attendance was never taken.
    const inPerson = await sessionAt(c.group.id, -300, 60);
    await owner.pool.query(
      `insert into attendance_records (session_id, student_id, workspace_id, status, method, marked_by_user_id)
       select $1, $2, workspace_id, 'PRESENT', 'HAND', $3 from group_sessions where id = $1`,
      [inPerson, salma.studentId, c.a.id],
    );
    const untaken = await sessionAt(c.group.id, -400, 60);
    // Ended only 30 minutes ago: not yet.
    const recent = await sessionAt(c.group.id, -90, 60);

    expect(await close()).toBeGreaterThanOrEqual(3);
    expect(await marks(online)).toEqual([
      { number: salma.number, status: 'LATE', method: 'ONLINE' },
      { number: noAccount.number, status: 'ABSENT', method: 'AUTO' },
    ]);
    expect(await marks(inPerson)).toEqual([
      { number: salma.number, status: 'PRESENT', method: 'HAND' },
      { number: noAccount.number, status: 'ABSENT', method: 'AUTO' },
    ]);
    expect(await marks(untaken)).toEqual([]);
    expect((await roll(untaken, c.a.as)).closedAt).toBeTruthy();
    expect((await roll(recent, c.a.as)).closedAt).toBeNull();

    // The group's page shows them with their numbers.
    const detail = await groupDetail(c.center.as, c.group.id);
    const shown = new Map(detail.recent.map((s) => [s.id, s]));
    expect(shown.get(online)).toMatchObject({ online: true, taken: true, came: 1, absent: 1 });
    expect(shown.get(untaken)).toMatchObject({ taken: false, came: 0 });
  });

  it('keeps a session whose attendance was begun when the timetable changes', async () => {
    const c = await classOf('IN_PERSON');
    const [salma] = (await students(c.center.as, c.group.id)).students;
    const id = await sessionAt(c.group.id, 30);
    await mark(id, c.a.as, salma.studentId, 'PRESENT').expect(200);
    // Three days away from today, so the new sessions never meet the kept one.
    const weekday = (new Date().getUTCDay() + 3) % 7;
    await setSlots(c.center.as, c.group.id, [slot({ weekday, startMinute: 600 })]);
    const kept = await owner.pool.query(`select 1 from group_sessions where id = $1`, [id]);
    expect(kept.rowCount).toBe(1);
  });

  it('takes students at the branch door to their session now', async () => {
    const c = await classOf('IN_PERSON');
    const [salma] = (await students(c.center.as, c.group.id)).students;
    const id = await sessionAt(c.group.id, 10);
    const door = `/api/v1/workspace/branches/${c.branchId}/door`;

    const screen = (await http.get(door).set(c.center.as).expect(200)).body.data as BranchDoor;
    expect(screen.sessions).toEqual([
      expect.objectContaining({
        id,
        expected: 2,
        came: 0,
        group: { id: c.group.id, name: c.group.name },
      }),
    ]);

    const came = (
      await http
        .post(`${door}/check-in`)
        .set(c.center.as)
        .send({ code: String(salma.number) })
        .expect(200)
    ).body.data as DoorResult;
    expect(came).toMatchObject({
      already: false,
      status: 'PRESENT',
      student: { id: salma.studentId, number: salma.number },
      session: { id, came: 1 },
    });
    const again = (
      await http
        .post(`${door}/check-in`)
        .set(c.center.as)
        .send({ code: String(salma.number) })
        .expect(200)
    ).body.data as DoorResult;
    expect(again.already).toBe(true);
    expect(await marks(id)).toEqual([
      { number: salma.number, status: 'PRESENT', method: 'NUMBER' },
    ]);

    // A student of the center with no session at this branch now.
    const other = await newGroup(
      c.center.as,
      group({ teacherUserId: c.b.id, branchId: c.branchId, roomId: c.small }),
    );
    const stranger = await enrol(c.center.as, other.id, {
      phone: phoneNo(next() + 8000),
      fullName: 'Karim Later',
    }).expect(201);
    const refused = await http
      .post(`${door}/check-in`)
      .set(c.center.as)
      .send({ code: String((stranger.body.data as GroupStudents).students[0].number) })
      .expect(409);
    expect(refused.body).toMatchObject({ code: 'NO_SESSION_NOW', name: 'Karim Later' });

    // A teacher of the center does not keep the door.
    await http.get(door).set(c.a.as).expect(403);
  });

  it('counts the attendance of each student, of the group and of the student themselves', async () => {
    const c = await classOf('IN_PERSON');
    const [salma, noAccount] = (await students(c.center.as, c.group.id)).students;
    await joinedLongAgo(c.group.id);
    const marked: [number, string, string][] = [
      [-3000, 'PRESENT', 'ABSENT'],
      [-2000, 'ABSENT', 'ABSENT'],
      [-1000, 'EXCUSED', 'LATE'],
    ];
    for (const [minutes, hers, his] of marked) {
      const id = await sessionAt(c.group.id, minutes);
      await mark(id, c.center.as, salma.studentId, hers).expect(200);
      await mark(id, c.center.as, noAccount.studentId, his).expect(200);
    }
    // Never taken: counts for nobody.
    await sessionAt(c.group.id, -500);

    const list = await students(c.center.as, c.group.id);
    const byId = new Map(list.students.map((s) => [s.studentId, s.attendance]));
    expect(byId.get(salma.studentId)).toEqual({ came: 1, counted: 2 });
    expect(byId.get(noAccount.studentId)).toEqual({ came: 1, counted: 3 });

    const groups = (await http.get('/api/v1/workspace/groups').set(c.center.as).expect(200)).body
      .data as GroupList;
    expect(groups.groups.find((g) => g.id === c.group.id)?.attendance).toEqual({
      came: 2,
      counted: 5,
    });

    const mine = (await http.get('/api/v1/learn/groups').set(auth(c.student.token)).expect(200))
      .body.data as MyGroup[];
    expect(mine[0].attendance).toEqual({
      rate: { came: 1, counted: 2 },
      recent: [
        expect.objectContaining({ status: 'EXCUSED' }),
        expect.objectContaining({ status: 'ABSENT' }),
        expect.objectContaining({ status: 'PRESENT' }),
      ],
    });
  });

  const notices = async (token: string, kind: string) =>
    (
      (await http.get('/api/v1/me/notifications').set(auth(token)).expect(200)).body
        .data as NotificationItem[]
    ).filter((n) => n.kind === kind);

  const userOf = async (studentId: string) =>
    (
      await owner.pool.query<{ user_id: string }>(
        `select user_id from center_students where id = $1`,
        [studentId],
      )
    ).rows[0].user_id;

  it('tells an absent student and their parents once, and shows it on the parent pages', async () => {
    const c = await classOf('IN_PERSON');
    const [salma, noAccount] = (await students(c.center.as, c.group.id)).students;
    await joinedLongAgo(c.group.id);
    const salmaUser = await userOf(salma.studentId);
    const parent = await signUp('PARENT');
    const code = (
      await http.post('/api/v1/family/parents/code').set(auth(c.student.token)).expect(201)
    ).body.data.code as string;
    await http.post('/api/v1/family/children').set(auth(parent.token)).send({ code }).expect(201);

    // Taken: the student without an account came, Salma did not; in another she came late.
    const taken = await sessionAt(c.group.id, -300);
    await mark(taken, c.center.as, noAccount.studentId, 'PRESENT').expect(200);
    const late = await sessionAt(c.group.id, -420);
    await mark(late, c.center.as, salma.studentId, 'LATE').expect(200);
    await mark(late, c.center.as, noAccount.studentId, 'PRESENT').expect(200);
    // Never taken: nobody is absent, nobody is told.
    await sessionAt(c.group.id, -540);
    await close();
    await close();
    expect(await marks(taken)).toContainEqual({
      number: salma.number,
      status: 'ABSENT',
      method: 'AUTO',
    });

    const hers = await notices(c.student.token, 'CENTER_ABSENT');
    expect(hers).toHaveLength(1);
    expect(hers[0]).toMatchObject({
      params: { group: c.group.name, day: cairoToday(new Date(Date.now() - 300 * 60_000)) },
      link: '/learn',
    });
    const theirs = await notices(parent.token, 'CHILD_ABSENT');
    expect(theirs).toHaveLength(1);
    expect(theirs[0]).toMatchObject({
      params: { child: salma.fullName, group: c.group.name },
      link: `/family/${salmaUser}`,
    });

    // The child's page: the year's rate and the latest marks.
    const page = (
      await http.get(`/api/v1/family/children/${salmaUser}`).set(auth(parent.token)).expect(200)
    ).body.data as ChildPage;
    expect(page.attendance).toEqual([
      {
        center: expect.objectContaining({ slug: c.slug }),
        group: { id: c.group.id, name: c.group.name },
        rate: { came: 1, counted: 2 },
        marks: [
          expect.objectContaining({ status: 'ABSENT' }),
          expect.objectContaining({ status: 'LATE' }),
        ],
      },
    ]);

    // The last full week: a session on its Monday, marked absent.
    const from = lastFullWeek(cairoToday());
    const lastWeek = (
      await owner.pool.query<{ id: string }>(
        `update group_sessions
           set starts_at = ($2::date + 2 + time '17:00') at time zone 'Africa/Cairo',
               ends_at = ($2::date + 2 + time '18:00') at time zone 'Africa/Cairo'
         where id = (select id from group_sessions where group_id = $1
                     order by starts_at desc limit 1)
         returning id`,
        [c.group.id, from],
      )
    ).rows[0].id;
    await owner.pool.query(
      `insert into attendance_records (session_id, student_id, workspace_id, status, method, marked_by_user_id)
       select $1, $2, workspace_id, 'ABSENT', 'HAND', $3 from group_sessions where id = $1`,
      [lastWeek, salma.studentId, c.a.id],
    );
    const week = (
      await http
        .get(`/api/v1/family/children/${salmaUser}/weeks/${from}`)
        .set(auth(parent.token))
        .expect(200)
    ).body.data as ChildWeek;
    expect(week.attendance).toEqual([
      expect.objectContaining({
        group: { id: c.group.id, name: c.group.name },
        rate: { came: 0, counted: 1 },
        marks: [expect.objectContaining({ status: 'ABSENT' })],
      }),
    ]);

    // The data file has the number, the group and the marks, never the card's code.
    const data = (await app
      .get(DatabaseService)
      .transaction((tx) => app.get(MyDataRepository, { strict: false }).of(tx, salmaUser), {
        platformAdmin: true,
      }))!;
    expect(data.centers).toEqual([expect.objectContaining({ number: salma.number })]);
    expect(data.groups).toEqual([expect.objectContaining({ group: c.group.name, endedAt: null })]);
    expect(data.attendance.map((a) => a.status).sort()).toEqual(['ABSENT', 'ABSENT', 'LATE']);
    const { card_code: cardCode } = (
      await owner.pool.query<{ card_code: string }>(
        `select card_code from center_students where id = $1`,
        [salma.studentId],
      )
    ).rows[0];
    const html = dataFile(data, 'en', new Date());
    expect(html).toContain('Your attendance at centers');
    expect(html).not.toContain(cardCode);
  });

  it('adds the sessions of the course groups to the performance facts', async () => {
    const s = await setUp();
    const course = (
      await http
        .post('/api/v1/workspace/courses')
        .set(s.center.as)
        .send({ title: `Mechanics ${next()}`, gradeLevelId, subjectId })
        .expect(201)
    ).body.data as { id: string };
    const g = await newGroup(
      s.center.as,
      group({
        teacherUserId: s.a.id,
        branchId: s.branchId,
        roomId: s.large,
        paymentType: 'FREE_WITH_COURSE',
        courseId: course.id,
        pricePiasters: undefined,
      }),
    );
    const n = next();
    await phoneStudent(phoneNo(n), `Omar ${n}`);
    await enrol(s.center.as, g.id, { phone: phoneNo(n) }).expect(201);
    await setSlots(s.center.as, g.id, [slot()]);
    await http
      .post('/api/v1/workspace/access')
      .set(s.center.as)
      .send({ identifier: phoneNo(n), target: { kind: 'COURSE', id: course.id }, endsOn: null })
      .expect(201);
    const [omar] = (await students(s.center.as, g.id)).students;
    const omarUser = await userOf(omar.studentId);
    const url = `/api/v1/workspace/students/${omarUser}/courses/${course.id}/performance`;
    await joinedLongAgo(g.id);
    for (const [minutes, status] of [
      [-4000, 'PRESENT'],
      [-3000, 'LATE'],
      [-2000, 'ABSENT'],
      [-1000, 'EXCUSED'],
    ] as const) {
      const id = await sessionAt(g.id, minutes);
      await mark(id, s.center.as, omar.studentId, status).expect(200);
    }
    const facts = (await http.get(url).set(s.center.as).expect(200)).body
      .data as StudentPerformance;
    expect(facts.facts.groups).toEqual({ held: 3, attended: 2, late: 1, absent: 1 });
  });
});
