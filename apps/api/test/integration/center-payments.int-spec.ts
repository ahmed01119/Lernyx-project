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
import type { DoorResult, GroupStudents, PrintedReceipt, StudentAccount } from '@edu/shared';
import type { GroupDetail } from '@edu/shared';
import { AppError } from '../../src/common/errors/app-error.js';
import {
  LIVE_ROOMS,
  type LiveRooms,
  type RoomPerson,
  type Seat,
} from '../../src/modules/live/application/live-rooms.port.js';

// Cash at a center's desk (M5.8a, D129): dues for months and attended sessions, receipts paying the
// oldest first, voids and discounts and who may make them, the group's page and the door.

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
  id: `pay-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('center payments', () => {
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
    const email = `pay-${n}@example.com`;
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
        slug: `pay-nour-${counter}`,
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

  const account = async (as: ReturnType<typeof auth>, studentId: string) =>
    (await http.get(`/api/v1/workspace/center-students/${studentId}/account`).set(as).expect(200))
      .body.data as StudentAccount;
  const collect = (as: ReturnType<typeof auth>, studentId: string, body: object) =>
    http.post(`/api/v1/workspace/center-students/${studentId}/receipts`).set(as).send(body);
  const students = async (as: ReturnType<typeof auth>, groupId: string) =>
    (await http.get(`/api/v1/workspace/groups/${groupId}/students`).set(as).expect(200)).body
      .data as GroupStudents;
  /** The student with an account in a class, by the name `classOf` gave them. */
  const salmaOf = async (as: ReturnType<typeof auth>, groupId: string) =>
    (await students(as, groupId)).students.find((s) => s.fullName.startsWith('Salma'))!;
  const startedAgo = (groupId: string, interval: string) =>
    owner.pool.query(
      `update group_enrollments set started_at = now() - $2::interval where group_id = $1`,
      [groupId, interval],
    );

  /** A member of the desk: collects and sees payments, with no discounts. */
  async function desk(c: { center: { workspaceId: string; as: ReturnType<typeof auth> } }) {
    const person = await signUp('TEACHER');
    await http
      .post('/api/v1/workspace/invitations')
      .set(c.center.as)
      .send({
        email: person.email,
        roleIds: [],
        extraPermissions: [
          'centers.payment.collect',
          'centers.payment.view',
          'centers.group.view_all',
        ],
      })
      .expect(201);
    const list = await http.get('/api/v1/me/invitations').set(auth(person.token)).expect(200);
    const invitation = (list.body.data as { id: string; workspace: { id: string } }[]).find(
      (i) => i.workspace.id === c.center.workspaceId,
    )!;
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(auth(person.token))
      .expect(200);
    return auth(person.token, c.center.workspaceId);
  }

  it('asks a month for each month of a place, pays the oldest first and keeps the rest', async () => {
    const c = await classOf('IN_PERSON');
    await startedAgo(c.group.id, '2 months');
    const salma = await salmaOf(c.center.as, c.group.id);

    // A teacher of the center sees no money.
    await http
      .get(`/api/v1/workspace/center-students/${salma.studentId}/account`)
      .set(c.a.as)
      .expect(403);
    expect((await salmaOf(c.a.as, c.group.id)).owedPiasters).toBeNull();
    await collect(c.a.as, salma.studentId, { amountPiasters: 100, method: 'CASH' }).expect(403);

    const before = await account(c.center.as, salma.studentId);
    expect(before).toMatchObject({ owedPiasters: 90_000, creditPiasters: 0 });
    expect(before.dues.map((d) => [d.kind, d.amountPiasters, d.status])).toEqual([
      ['MONTH', 30_000, 'OPEN'],
      ['MONTH', 30_000, 'OPEN'],
      ['MONTH', 30_000, 'OPEN'],
    ]);

    const first = (
      await collect(c.center.as, salma.studentId, {
        amountPiasters: 45_000,
        method: 'CASH',
        branchId: c.branchId,
        note: 'Two months',
      }).expect(201)
    ).body.data;
    expect(first.receipt).toMatchObject({ number: 1, amountPiasters: 45_000, voided: null });
    expect(first.receipt.branch).toMatch(/^Dokki/);
    expect((first.account as StudentAccount).dues.map((d) => d.status)).toEqual([
      'PAID',
      'PART',
      'OPEN',
    ]);
    const second = (
      await collect(c.center.as, salma.studentId, {
        amountPiasters: 60_000,
        method: 'TRANSFER',
      }).expect(201)
    ).body.data;
    expect(second.receipt.number).toBe(2);
    expect(second.account).toMatchObject({ owedPiasters: 0, creditPiasters: 15_000 });

    // The group's page: paid up, and the student without an account owes his three months.
    const list = await students(c.center.as, c.group.id);
    expect(list.students.map((s) => s.owedPiasters).sort()).toEqual([0, 90_000]);

    // The printed receipt says what is left.
    const printed = (
      await http
        .get(`/api/v1/workspace/center-receipts/${second.receipt.id}`)
        .set(c.center.as)
        .expect(200)
    ).body.data as PrintedReceipt;
    expect(printed).toMatchObject({
      student: { number: salma.number },
      receipt: { number: 2, method: 'TRANSFER' },
      owedPiasters: 0,
      creditPiasters: 15_000,
    });

    // The door tells the desk what the other student owes, and lets them in.
    const other = list.students.find((s) => s.owedPiasters)!;
    await sessionAt(c.group.id, -5);
    const came = (
      await http
        .post(`/api/v1/workspace/branches/${c.branchId}/door/check-in`)
        .set(c.center.as)
        .send({ code: String(other.number) })
        .expect(200)
    ).body.data as DoorResult;
    expect(came).toMatchObject({ status: 'PRESENT', owedPiasters: 90_000 });
  });

  it('asks each session attended in a per-session group, and lets go of one no longer so', async () => {
    const s = await setUp();
    const g = await newGroup(
      s.center.as,
      group({
        teacherUserId: s.a.id,
        branchId: s.branchId,
        roomId: s.large,
        paymentType: 'PER_SESSION',
        pricePiasters: 5_000,
      }),
    );
    const n = next();
    await phoneStudent(phoneNo(n), `Salma ${n}`);
    await enrol(s.center.as, g.id, { phone: phoneNo(n) }).expect(201);
    await setSlots(s.center.as, g.id, [slot()]);
    await startedAgo(g.id, '30 days');
    const salma = await salmaOf(s.center.as, g.id);
    const one = await sessionAt(g.id, -300);
    const two = await sessionAt(g.id, -180);
    const mark = (session: string, status: string) =>
      owner.pool.query(
        `insert into attendance_records (session_id, student_id, workspace_id, status, method)
         select $1, $2, workspace_id, $3, 'AUTO' from group_sessions where id = $1
         on conflict (session_id, student_id) do update set status = excluded.status`,
        [session, salma.studentId, status],
      );
    await mark(one, 'PRESENT');
    await mark(two, 'ABSENT');
    expect((await account(s.center.as, salma.studentId)).dues).toEqual([
      expect.objectContaining({ kind: 'SESSION', amountPiasters: 5_000, month: null }),
    ]);
    await mark(two, 'LATE');
    expect((await account(s.center.as, salma.studentId)).owedPiasters).toBe(10_000);

    await collect(s.center.as, salma.studentId, { amountPiasters: 10_000, method: 'CASH' }).expect(
      201,
    );
    // A mark changed to absent: its session is no longer asked, and what paid it is credit.
    await mark(one, 'ABSENT');
    expect(await account(s.center.as, salma.studentId)).toMatchObject({
      owedPiasters: 0,
      creditPiasters: 5_000,
      dues: [expect.objectContaining({ sessionAt: expect.any(String), status: 'PAID' })],
    });
  });

  it('voids the desk its own receipt that day, and leaves the rest and discounts to adjust', async () => {
    const c = await classOf('IN_PERSON');
    const salma = await salmaOf(c.center.as, c.group.id);
    const desk1 = await desk(c);
    const voidIt = (as: ReturnType<typeof auth>, id: string, reason?: string) =>
      http
        .post(`/api/v1/workspace/center-receipts/${id}/void`)
        .set(as)
        .send(reason ? { reason } : {});

    const mine = (
      await collect(desk1, salma.studentId, { amountPiasters: 30_000, method: 'CASH' }).expect(201)
    ).body.data.receipt;
    await voidIt(desk1, mine.id).expect(400);
    const after = (await voidIt(desk1, mine.id, 'Wrong student').expect(200)).body
      .data as StudentAccount;
    expect(after.owedPiasters).toBe(30_000);
    expect(after.receipts[0]).toMatchObject({
      id: mine.id,
      voided: { reason: 'Wrong student', by: expect.any(String) },
    });
    expect((await voidIt(desk1, mine.id, 'Again').expect(409)).body.code).toBe('RECEIPT_VOIDED');

    const owners = (
      await collect(c.center.as, salma.studentId, {
        amountPiasters: 30_000,
        method: 'CASH',
      }).expect(201)
    ).body.data.receipt;
    expect((await voidIt(desk1, owners.id, 'Mine now').expect(403)).body.code).toBe(
      'VOID_NEEDS_ADJUST',
    );

    const due = after.dues[0];
    const discount = (as: ReturnType<typeof auth>, body: object) =>
      http.post(`/api/v1/workspace/center-dues/${due.id}/discount`).set(as).send(body);
    await discount(desk1, { amountPiasters: 30_000, reason: 'Orphan' }).expect(403);
    await discount(c.center.as, { amountPiasters: 10_000 }).expect(400);
    expect(
      (await discount(c.center.as, { amountPiasters: 40_000, reason: 'Too much' }).expect(400)).body
        .code,
    ).toBe('DISCOUNT_TOO_BIG');
    const waived = (
      await discount(c.center.as, { amountPiasters: 30_000, reason: 'Orphan' }).expect(200)
    ).body.data as StudentAccount;
    expect(waived).toMatchObject({ owedPiasters: 0, creditPiasters: 30_000 });
    expect(waived.dues[0]).toMatchObject({ status: 'WAIVED', discountReason: 'Orphan' });

    const actions = (
      await owner.pool.query<{ action: string }>(
        `select action from audit_logs where workspace_id = $1 and action like 'centers.payment.%'
         order by occurred_at`,
        [c.center.workspaceId],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'centers.payment.collect',
      'centers.payment.void',
      'centers.payment.collect',
      'centers.payment.discount',
    ]);
  });

  it("keeps the price months fell due at when a group's price changes", async () => {
    const c = await classOf('IN_PERSON');
    await startedAgo(c.group.id, '1 month');
    const salma = await salmaOf(c.center.as, c.group.id);
    await http
      .patch(`/api/v1/workspace/groups/${c.group.id}`)
      .set(c.center.as)
      .send(
        group({
          name: c.group.name,
          teacherUserId: c.a.id,
          branchId: c.branchId,
          roomId: c.large,
          pricePiasters: 40_000,
        }),
      )
      .expect(200);
    expect((await account(c.center.as, salma.studentId)).dues.map((d) => d.amountPiasters)).toEqual(
      [30_000, 30_000],
    );
  });
});
