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
import { BookingSweeper } from '../../src/modules/centers/application/booking-sweeper.js';
import { WaitlistEngine } from '../../src/modules/centers/application/waitlist-engine.js';

// A center's students in groups (M5.5a, D103): registering by phone (a new record, an account's
// name, a record claimed when the student signs up later), capacity, clashes as warnings, who
// sees and who registers, the student's own groups, and the plan's student limit.

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `enrol-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('students in groups', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  const otp: OtpMessage[] = [];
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
    const email = `enrol-${n}@example.com`;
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
        slug: `enrol-nour-${counter}`,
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

  it('registers students by phone, keeps to capacity, warns of clashes and refuses others', async () => {
    const { center, a, b, large, branchId } = await setUp();
    const g1 = await newGroup(
      center.as,
      group({ teacherUserId: a.id, branchId, roomId: large, capacity: 2 }),
    );
    const g2 = await newGroup(
      center.as,
      group({ teacherUserId: b.id, branchId, roomId: large, capacity: 5 }),
    );
    await http
      .put(`/api/v1/workspace/groups/${g1.id}/slots`)
      .set(center.as)
      .send({ slots: [slot()] })
      .expect(200);
    const [p1, p2, p3] = [phoneNo(1), phoneNo(2), phoneNo(3)];
    // Unknown phone: the desk must type a name.
    const unknown = await http
      .get('/api/v1/workspace/center-students/lookup')
      .query({ phone: p1 })
      .set(center.as)
      .expect(200);
    expect(unknown.body.data).toEqual({ found: null, fullName: null, hasAccount: false });
    const noName = await enrol(center.as, g1.id, { phone: p1 }).expect(400);
    expect(noName.body.errors).toEqual([{ field: 'fullName', code: 'REQUIRED' }]);
    const first = await enrol(center.as, g1.id, { phone: p1, fullName: 'Mona Placeholder' }).expect(
      201,
    );
    expect(first.body.data.students).toMatchObject([
      { fullName: 'Mona Placeholder', phone: e164(p1), hasAccount: false },
    ]);

    // A phone with an account: its name is used and the record is linked.
    const omar = await phoneStudent(p2, 'Omar Account');
    const known = await http
      .get('/api/v1/workspace/center-students/lookup')
      .query({ phone: p2 })
      .set(center.as)
      .expect(200);
    expect(known.body.data).toEqual({
      found: 'ACCOUNT',
      fullName: 'Omar Account',
      hasAccount: true,
    });
    const second = await enrol(center.as, g1.id, { phone: p2, fullName: 'Ignored' }).expect(201);
    expect(second.body.data.students.map((s: { fullName: string }) => s.fullName)).toEqual([
      'Mona Placeholder',
      'Omar Account',
    ]);

    // Twice, full, and a capacity below the students now.
    expect((await enrol(center.as, g1.id, { phone: p1 }).expect(409)).body.code).toBe(
      'ALREADY_ENROLLED',
    );
    const full = await enrol(center.as, g1.id, { phone: p3, fullName: 'Third One' }).expect(409);
    expect(full.body).toMatchObject({ code: 'GROUP_FULL', capacity: 2 });
    const list = await http.get('/api/v1/workspace/groups').set(center.as).expect(200);
    expect(list.body.data.groups.find((g: { id: string }) => g.id === g1.id).enrolledCount).toBe(2);
    const g1Detail = (
      await http.get(`/api/v1/workspace/groups/${g1.id}`).set(center.as).expect(200)
    ).body.data;
    const lower = await http
      .patch(`/api/v1/workspace/groups/${g1.id}`)
      .set(center.as)
      .send({
        ...group({}),
        name: g1Detail.name,
        teacherUserId: a.id,
        branchId,
        roomId: large,
        capacity: 1,
      })
      .expect(400);
    expect(lower.body.errors).toEqual([{ field: 'capacity', code: 'BELOW_ENROLLED' }]);
    await enrol(center.as, g1.id, { phone: '12345' }).expect(400);

    // The same student in an overlapping group: a warning, not a refusal. Saturday 16:30 clashes
    // in the room first, so g2 goes online.
    await http
      .put(`/api/v1/workspace/groups/${g2.id}/slots`)
      .set(center.as)
      .send({ slots: [slot({ startMinute: 990 })] })
      .expect(409);
    await http
      .patch(`/api/v1/workspace/groups/${g2.id}`)
      .set(center.as)
      .send({
        ...group({}),
        name: g2.name,
        teacherUserId: b.id,
        branchId,
        mode: 'ONLINE',
        roomId: null,
        capacity: 5,
      })
      .expect(200);
    await http
      .put(`/api/v1/workspace/groups/${g2.id}/slots`)
      .set(center.as)
      .send({ slots: [slot({ startMinute: 990 })] })
      .expect(200);
    const clash = await enrol(center.as, g2.id, { phone: p1 }).expect(201);
    expect(clash.body.data.clashes).toEqual([{ groupId: g1.id, groupName: g1.name }]);

    // The group's teacher sees its students; another teacher does not; teachers cannot register.
    await http.get(`/api/v1/workspace/groups/${g1.id}/students`).set(a.as).expect(200);
    await http.get(`/api/v1/workspace/groups/${g1.id}/students`).set(b.as).expect(404);
    await enrol(a.as, g1.id, { phone: p3, fullName: 'Third One' }).expect(403);

    // The student with an account sees their group, with its times.
    const mine = (await http.get('/api/v1/learn/groups').set(auth(omar.token)).expect(200)).body
      .data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      group: { id: g1.id, name: g1.name },
      slots: [{ weekday: 6, startMinute: 960, durationMinutes: 90 }],
    });
    expect(mine[0].center.slug).toMatch(/^enrol-nour-/);

    // Signing up later with the registered phone claims the record and both groups.
    const mona = await phoneStudent(p1, 'Mona Herself');
    const hers = (await http.get('/api/v1/learn/groups').set(auth(mona.token)).expect(200)).body
      .data;
    expect(hers.map((g: { group: { id: string } }) => g.group.id).sort()).toEqual(
      [g1.id, g2.id].sort(),
    );
    const now = await http
      .get(`/api/v1/workspace/groups/${g1.id}/students`)
      .set(center.as)
      .expect(200);
    expect(now.body.data.students[0]).toMatchObject({
      fullName: 'Mona Placeholder',
      hasAccount: true,
    });
    // Nobody else's groups.
    const stranger = await phoneStudent(p3, 'Stranger');
    expect(
      (await http.get('/api/v1/learn/groups').set(auth(stranger.token)).expect(200)).body.data,
    ).toEqual([]);
  });

  it("keeps to the plan's student limit, counting each student once", async () => {
    const { center, a, large, branchId } = await setUp();
    const g1 = await newGroup(center.as, group({ teacherUserId: a.id, branchId, roomId: large }));
    const g2 = await newGroup(center.as, group({ teacherUserId: a.id, branchId, roomId: large }));
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en, audience) values ('TEST_ENROL_ONE', 'واحد', 'One', 'CENTER')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, 1, 10, 5 from platform_plans where code = 'TEST_ENROL_ONE'
      on conflict do nothing`);
    await owner.pool.query(
      `update workspace_subscriptions set plan_version_id = (
         select v.id from platform_plan_versions v join platform_plans p on p.id = v.plan_id
         where p.code = 'TEST_ENROL_ONE')
       where workspace_id = $1`,
      [center.workspaceId],
    );
    await app.get(RedisService).client.flushall();
    const [p1, p2] = [phoneNo(11), phoneNo(12)];
    await enrol(center.as, g1.id, { phone: p1, fullName: 'Only One' }).expect(201);
    const over = await enrol(center.as, g1.id, { phone: p2, fullName: 'Two' }).expect(403);
    expect(over.body).toMatchObject({ code: 'PLAN_LIMIT_REACHED', resource: 'students', limit: 1 });
    // The same student in a second group is still one student.
    await enrol(center.as, g2.id, { phone: p1 }).expect(201);
  });

  it('offers freed places in order for 24 hours, then to the next', async () => {
    const { center, a, large, branchId } = await setUp();
    const g = await newGroup(
      center.as,
      group({ teacherUserId: a.id, branchId, roomId: large, capacity: 1 }),
    );
    const detail = (await http.get(`/api/v1/workspace/groups/${g.id}`).set(center.as).expect(200))
      .body.data;
    const resize = (capacity: number) =>
      http
        .patch(`/api/v1/workspace/groups/${g.id}`)
        .set(center.as)
        .send({
          ...group({}),
          name: detail.name,
          teacherUserId: a.id,
          branchId,
          roomId: large,
          capacity,
        })
        .expect(200);
    const wait = (body: object) =>
      http.post(`/api/v1/workspace/groups/${g.id}/waitlist`).set(center.as).send(body);
    const list = async () =>
      (await http.get(`/api/v1/workspace/groups/${g.id}/waitlist`).set(center.as).expect(200)).body
        .data.entries as {
        id: string;
        fullName: string;
        status: string;
        position: number | null;
        offerExpiresAt: string | null;
      }[];
    const [p1, p2, p3, p4] = [phoneNo(21), phoneNo(22), phoneNo(23), phoneNo(24)];

    // A group with a free place takes students directly.
    expect((await wait({ phone: p1, fullName: 'First' }).expect(409)).body.code).toBe(
      'GROUP_HAS_PLACES',
    );
    await enrol(center.as, g.id, { phone: p1, fullName: 'First' }).expect(201);
    const omar = await phoneStudent(p2, 'Omar Waiting');
    await wait({ phone: p2 }).expect(201);
    await wait({ phone: p3, fullName: 'No Account Waiting' }).expect(201);
    expect((await wait({ phone: p2 }).expect(409)).body.code).toBe('ALREADY_WAITING');
    expect((await wait({ phone: p1 }).expect(409)).body.code).toBe('ALREADY_ENROLLED');
    expect((await list()).map((e) => [e.fullName, e.status, e.position])).toEqual([
      ['Omar Waiting', 'WAITING', 1],
      ['No Account Waiting', 'WAITING', 2],
    ]);

    // A second place: offered to the first one waiting and held for them for 24 hours.
    await resize(2);
    let entries = await list();
    expect(entries.map((e) => [e.fullName, e.status, e.position])).toEqual([
      ['Omar Waiting', 'OFFERED', null],
      ['No Account Waiting', 'WAITING', 1],
    ]);
    const hours = (new Date(entries[0].offerExpiresAt!).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    expect(
      (await enrol(center.as, g.id, { phone: p4, fullName: 'Fourth' }).expect(409)).body.code,
    ).toBe('GROUP_FULL');
    const told = (await http.get('/api/v1/me/notifications').set(auth(omar.token)).expect(200)).body
      .data;
    expect(told.map((n: { kind: string }) => n.kind)).toContain('GROUP_PLACE_OFFERED');
    const offers = (await http.get('/api/v1/learn/group-offers').set(auth(omar.token)).expect(200))
      .body.data;
    expect(offers).toMatchObject([{ group: { id: g.id }, slots: [] }]);

    // Declined: the place passes on; the desk hears about a student with no account.
    await http
      .post(`/api/v1/learn/group-offers/${offers[0].id}/decline`)
      .set(auth(omar.token))
      .expect(204);
    await http
      .post(`/api/v1/learn/group-offers/${offers[0].id}/accept`)
      .set(auth(omar.token))
      .expect(409);
    entries = await list();
    expect(entries.map((e) => [e.fullName, e.status])).toEqual([['No Account Waiting', 'OFFERED']]);
    const desk = (
      await http.get('/api/v1/me/notifications').set(auth(center.user.token)).expect(200)
    ).body.data;
    expect(desk.map((n: { kind: string }) => n.kind)).toContain('WAITLIST_CALL');

    // Run out: the worker passes it on; nobody is left, so the place is free again.
    await owner.pool.query(
      `update group_waitlist set offer_expires_at = now() - interval '1 minute' where id = $1`,
      [entries[0].id],
    );
    expect(await app.get(WaitlistEngine).sweep()).toBe(0);
    expect(await list()).toEqual([]);
    await enrol(center.as, g.id, { phone: p4, fullName: 'Fourth' }).expect(201);

    // Accepting: Omar waits again, a third place comes, and he takes it from his home.
    await wait({ phone: p2 }).expect(201);
    await resize(3);
    const again = (await http.get('/api/v1/learn/group-offers').set(auth(omar.token)).expect(200))
      .body.data;
    await http
      .post(`/api/v1/learn/group-offers/${again[0].id}/accept`)
      .set(auth(omar.token))
      .expect(204);
    const mine = (await http.get('/api/v1/learn/groups').set(auth(omar.token)).expect(200)).body
      .data;
    expect(mine.map((x: { group: { id: string } }) => x.group.id)).toEqual([g.id]);

    // The desk gives an offered place itself, or takes someone off the list.
    const [p5, p6] = [phoneNo(25), phoneNo(26)];
    await wait({ phone: p5, fullName: 'Fifth' }).expect(201);
    await wait({ phone: p6, fullName: 'Sixth' }).expect(201);
    await resize(4);
    entries = await list();
    expect(entries.map((e) => [e.fullName, e.status])).toEqual([
      ['Fifth', 'OFFERED'],
      ['Sixth', 'WAITING'],
    ]);
    const given = await http
      .post(`/api/v1/workspace/waitlist/${entries[0].id}/enroll`)
      .set(center.as)
      .expect(200);
    expect(given.body.data.students).toHaveLength(4);
    await http
      .post(`/api/v1/workspace/waitlist/${entries[1].id}/remove`)
      .set(center.as)
      .expect(200);
    expect(await list()).toEqual([]);
    await http
      .post(`/api/v1/workspace/waitlist/${entries[1].id}/remove`)
      .set(center.as)
      .expect(404);
    // Teachers see the list but cannot change it.
    await http.get(`/api/v1/workspace/groups/${g.id}/waitlist`).set(a.as).expect(200);
    await http
      .post(`/api/v1/workspace/groups/${g.id}/waitlist`)
      .set(a.as)
      .send({ phone: p6 })
      .expect(403);
  });

  it('moves students between groups and ends places, keeping history and passing places on', async () => {
    const { center, a, b, large, branchId } = await setUp();
    const g1 = await newGroup(
      center.as,
      group({ teacherUserId: a.id, branchId, roomId: large, capacity: 5 }),
    );
    const g2 = await newGroup(
      center.as,
      group({ teacherUserId: b.id, branchId, roomId: large, capacity: 1 }),
    );
    const [p1, p2, p3, p4] = [phoneNo(31), phoneNo(32), phoneNo(33), phoneNo(34)];
    const omar = await phoneStudent(p1, 'Omar Moving');
    const placed = await enrol(center.as, g1.id, { phone: p1 }).expect(201);
    await enrol(center.as, g1.id, { phone: p2, fullName: 'Staying Student' }).expect(201);
    await enrol(center.as, g2.id, { phone: p3, fullName: 'Leaving Student' }).expect(201);
    await http
      .post(`/api/v1/workspace/groups/${g2.id}/waitlist`)
      .set(center.as)
      .send({ phone: p4, fullName: 'Next In Line' })
      .expect(201);
    const omarPlace = placed.body.data.students.find(
      (s: { fullName: string }) => s.fullName === 'Omar Moving',
    ).enrollmentId as string;
    const transfer = (id: string, toGroupId: string) =>
      http.post(`/api/v1/workspace/enrollments/${id}/transfer`).set(center.as).send({ toGroupId });
    const withdraw = (as: ReturnType<typeof auth>, id: string, body: object) =>
      http.post(`/api/v1/workspace/enrollments/${id}/withdraw`).set(as).send(body);

    // The choice: the other open groups, with their places left.
    const targets = (
      await http
        .get(`/api/v1/workspace/groups/${g1.id}/transfer-targets`)
        .set(center.as)
        .expect(200)
    ).body.data;
    expect(targets).toEqual([expect.objectContaining({ id: g2.id, free: 0, sameTrack: true })]);

    // Refused: a full group, the same group. Nothing changes.
    expect((await transfer(omarPlace, g2.id).expect(409)).body.code).toBe('GROUP_FULL');
    expect((await transfer(omarPlace, g1.id).expect(400)).body.errors).toEqual([
      { field: 'toGroupId', code: 'SAME_GROUP' },
    ]);
    let mine = (await http.get('/api/v1/learn/groups').set(auth(omar.token)).expect(200)).body.data;
    expect(mine.map((m: { group: { id: string } }) => m.group.id)).toEqual([g1.id]);

    // Moved: out of the old group into the new one at once, with the history kept.
    const g3 = await newGroup(
      center.as,
      group({ teacherUserId: b.id, branchId, roomId: large, capacity: 3 }),
    );
    const moved = (await transfer(omarPlace, g3.id).expect(200)).body.data;
    expect(moved.students.map((s: { fullName: string }) => s.fullName)).toEqual([
      'Staying Student',
    ]);
    expect(moved.former).toMatchObject([
      {
        fullName: 'Omar Moving',
        reason: 'TRANSFER',
        note: null,
        movedTo: { id: g3.id, name: g3.name },
      },
    ]);
    mine = (await http.get('/api/v1/learn/groups').set(auth(omar.token)).expect(200)).body.data;
    expect(mine.map((m: { group: { id: string } }) => m.group.id)).toEqual([g3.id]);
    let told = (await http.get('/api/v1/me/notifications').set(auth(omar.token)).expect(200)).body
      .data;
    expect(told[0]).toMatchObject({
      kind: 'GROUP_TRANSFERRED',
      params: { from: g1.name, to: g3.name },
    });
    expect((await transfer(omarPlace, g2.id).expect(404)).body.code).toBe('ENROLLMENT_NOT_FOUND');

    // Ended with a reason: the freed place is offered to the one waiting.
    const g2now = (
      await http.get(`/api/v1/workspace/groups/${g2.id}/students`).set(center.as).expect(200)
    ).body.data;
    const leaving = g2now.students[0].enrollmentId as string;
    expect((await withdraw(center.as, leaving, {}).expect(400)).body.errors).toEqual([
      { field: 'reason', code: 'REQUIRED' },
    ]);
    await withdraw(a.as, leaving, { reason: 'MONEY' }).expect(403);
    const ended = (
      await withdraw(center.as, leaving, {
        reason: 'MONEY',
        note: 'Will come back next term',
      }).expect(200)
    ).body.data;
    expect(ended.students).toEqual([]);
    expect(ended.held).toBe(1);
    expect(ended.former).toMatchObject([
      {
        fullName: 'Leaving Student',
        reason: 'MONEY',
        note: 'Will come back next term',
        movedTo: null,
      },
    ]);
    const waiting = (
      await http.get(`/api/v1/workspace/groups/${g2.id}/waitlist`).set(center.as).expect(200)
    ).body.data.entries;
    expect(waiting).toMatchObject([{ fullName: 'Next In Line', status: 'OFFERED' }]);

    // Teachers see who left; a student who left can come back.
    const seen = (
      await http.get(`/api/v1/workspace/groups/${g1.id}/students`).set(a.as).expect(200)
    ).body.data;
    expect(seen.former).toHaveLength(1);
    await enrol(center.as, g1.id, { phone: p1 }).expect(201);
    const inG3 = (
      await http.get(`/api/v1/workspace/groups/${g3.id}/students`).set(center.as).expect(200)
    ).body.data.students[0].enrollmentId;
    await withdraw(center.as, inG3, { reason: 'SCHEDULE' }).expect(200);
    told = (await http.get('/api/v1/me/notifications').set(auth(omar.token)).expect(200)).body.data;
    expect(told[0]).toMatchObject({ kind: 'GROUP_PLACE_ENDED', params: { group: g3.name } });
    mine = (await http.get('/api/v1/learn/groups').set(auth(omar.token)).expect(200)).body.data;
    expect(mine.map((m: { group: { id: string } }) => m.group.id)).toEqual([g1.id]);
  });

  it('takes booking requests from the center page for the desk to confirm or decline', async () => {
    const { center, a, b, large, branchId } = await setUp();
    const slug = (
      await owner.pool.query<{ slug: string }>(`select slug from workspaces where id = $1`, [
        center.workspaceId,
      ])
    ).rows[0].slug;
    const g1 = await newGroup(
      center.as,
      group({ teacherUserId: a.id, branchId, roomId: large, capacity: 10 }),
    );
    const g2 = await newGroup(
      center.as,
      group({ teacherUserId: b.id, branchId, roomId: large, capacity: 1 }),
    );
    const g3 = await newGroup(
      center.as,
      group({ teacherUserId: a.id, branchId, roomId: large, capacity: 10 }),
    );
    const g4 = await newGroup(
      center.as,
      group({ teacherUserId: b.id, branchId, roomId: large, capacity: 10 }),
    );
    // Only groups with weekly times show on the page: each meets on its own day.
    for (const [day, g] of [g1, g2, g3, g4].entries()) {
      await http
        .put(`/api/v1/workspace/groups/${g.id}/slots`)
        .set(center.as)
        .send({ slots: [slot({ weekday: day })] })
        .expect(200);
    }
    const places = async () =>
      (await http.get(`/api/v1/public/centers/${slug}/places`).expect(200)).body.data
        .groups as Record<string, string>;
    expect(await places()).toMatchObject({ [g1.id]: 'OPEN', [g2.id]: 'FEW' });
    await enrol(center.as, g2.id, { phone: phoneNo(41), fullName: 'Already There' }).expect(201);
    expect((await places())[g2.id]).toBe('FULL');

    const book = (token: string, body: object) =>
      http
        .post('/api/v1/learn/bookings')
        .set(auth(token))
        .send({ center: slug, ...body });
    const kinds = (n: { kind: string }[]) => n.map((x) => x.kind);

    // An account with no confirmed phone gives one; a full group means its waitlist.
    const sara = await signUp();
    expect((await book(sara.token, { groupId: g1.id }).expect(400)).body.errors).toEqual([
      { field: 'phone', code: 'REQUIRED' },
    ]);
    const p42 = phoneNo(42);
    const first = (await book(sara.token, { groupId: g1.id, phone: p42 }).expect(201)).body.data;
    expect(first).toMatchObject({
      phoneKnown: false,
      items: [{ kind: 'PLACE', group: { id: g1.id } }],
    });
    expect((await book(sara.token, { groupId: g1.id, phone: p42 }).expect(409)).body.code).toBe(
      'ALREADY_REQUESTED',
    );
    await book(sara.token, { groupId: g2.id, phone: p42 }).expect(201);
    const told = (
      await http.get('/api/v1/me/notifications').set(auth(center.user.token)).expect(200)
    ).body.data;
    expect(kinds(told)).toContain('BOOKING_REQUESTED');

    // The desk sees them; teachers do not.
    let desk = (await http.get('/api/v1/workspace/bookings').set(center.as).expect(200)).body.data
      .items;
    expect(
      desk.map((d: { kind: string; group: { id: string }; free: number }) => [
        d.group.id,
        d.kind,
        d.free,
      ]),
    ).toEqual([
      [g1.id, 'PLACE', 10],
      [g2.id, 'WAITLIST', 0],
    ]);
    expect(
      (await http.get('/api/v1/workspace/bookings/waiting').set(center.as).expect(200)).body.data,
    ).toEqual({ count: 2 });
    await http.get('/api/v1/workspace/bookings').set(a.as).expect(403);

    // Confirmed: a place, and the record joins her account; the full group takes her on its list.
    const confirm = (id: string, as?: string) =>
      http
        .post(`/api/v1/workspace/bookings/${id}/confirm`)
        .set(center.as)
        .send(as ? { as } : {});
    await confirm(desk[0].id).expect(200);
    const mine = (await http.get('/api/v1/learn/groups').set(auth(sara.token)).expect(200)).body
      .data;
    expect(mine.map((m: { group: { id: string } }) => m.group.id)).toEqual([g1.id]);
    expect((await confirm(desk[1].id).expect(409)).body.code).toBe('GROUP_FULL');
    const listed = (await confirm(desk[1].id, 'WAITLIST').expect(200)).body.data;
    expect(listed.items).toEqual([]);
    const waiting = (
      await http.get(`/api/v1/workspace/groups/${g2.id}/waitlist`).set(center.as).expect(200)
    ).body.data.entries;
    expect(waiting).toMatchObject([{ phone: e164(p42), status: 'WAITING', hasAccount: true }]);
    expect((await confirm(desk[0].id).expect(409)).body.code).toBe('BOOKING_ENDED');
    const heard = (await http.get('/api/v1/me/notifications').set(auth(sara.token)).expect(200))
      .body.data;
    expect(kinds(heard).slice(0, 2)).toEqual(['BOOKING_WAITLISTED', 'BOOKING_CONFIRMED']);

    // A confirmed phone is used as it is; at most 3 open requests; cancel; decline; run out.
    const p43 = phoneNo(43);
    const omar = await phoneStudent(p43, 'Omar Booking');
    expect(
      (await http.get('/api/v1/learn/bookings').set(auth(omar.token)).expect(200)).body.data,
    ).toEqual({
      items: [],
      phoneKnown: true,
    });
    await book(omar.token, { groupId: g1.id }).expect(201);
    await book(omar.token, { groupId: g3.id }).expect(201);
    const three = (await book(omar.token, { groupId: g4.id }).expect(201)).body.data.items;
    expect((await book(omar.token, { groupId: g2.id }).expect(409)).body.code).toBe(
      'TOO_MANY_BOOKINGS',
    );
    const left = (
      await http
        .post(`/api/v1/learn/bookings/${three[0].id}/cancel`)
        .set(auth(omar.token))
        .expect(200)
    ).body.data;
    expect(left.items).toHaveLength(2);
    desk = (await http.get('/api/v1/workspace/bookings').set(center.as).expect(200)).body.data
      .items;
    expect(desk.map((d: { phone: string }) => d.phone)).toEqual([e164(p43), e164(p43)]);
    await http
      .post(`/api/v1/workspace/bookings/${desk[0].id}/decline`)
      .set(center.as)
      .send({ reason: 'Group is for girls only' })
      .expect(200);
    await owner.pool.query(
      `update group_bookings set expires_at = now() - interval '1 minute' where id = $1`,
      [desk[1].id],
    );
    expect(await app.get(BookingSweeper).sweep()).toBeGreaterThanOrEqual(1);
    expect(
      (await http.get('/api/v1/learn/bookings').set(auth(omar.token)).expect(200)).body.data.items,
    ).toEqual([]);
    const omarHeard = (await http.get('/api/v1/me/notifications').set(auth(omar.token)).expect(200))
      .body.data;
    expect(omarHeard[0]).toMatchObject({ kind: 'BOOKING_EXPIRED' });
    expect(omarHeard[1]).toMatchObject({
      kind: 'BOOKING_DECLINED',
      params: { reason: 'Group is for girls only' },
    });

    // A center that stops taking requests.
    const page = (await http.get('/api/v1/workspace/public-page').set(center.as).expect(200)).body
      .data;
    await http
      .put('/api/v1/workspace/public-page')
      .set(center.as)
      .send({
        headline: '',
        bio: '',
        whatsapp: '',
        links: { facebook: '', youtube: '', tiktok: '', telegram: '' },
        inDirectory: true,
        acceptsBookings: false,
        version: page.version,
      })
      .expect(200);
    expect((await book(omar.token, { groupId: g3.id }).expect(409)).body.code).toBe(
      'BOOKINGS_CLOSED',
    );
  });
});
