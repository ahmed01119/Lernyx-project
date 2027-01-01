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

// A center's groups and weekly timetable (M5.3, D98): sessions made from slots in Cairo time,
// room and teacher clashes refused (also for two saves at once), teachers seeing their own
// groups, past sessions kept when slots change, and the teacher's view of books.

const ENCRYPTION_KEY = 'integration-test-data-key-0123456789';
const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;
const device = (n: number) => ({
  id: `cgroup-device-${n}-${'w'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('center groups', () => {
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
    const email = `cgroup-${n}@example.com`;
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
        slug: `cgroup-nour-${counter}`,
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

  const cairoTime = (iso: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));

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

  async function course(as: ReturnType<typeof auth>, title: string) {
    const res = await http
      .post('/api/v1/workspace/courses')
      .set(as)
      .send({ title, gradeLevelId, subjectId })
      .expect(201);
    return res.body.data as { id: string; version: number; teachers: { userId: string }[] };
  }

  it('makes sessions from weekly slots in Cairo time and refuses clashes', async () => {
    const s = await setUp();
    const g1 = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.small }),
    );
    const set = await http
      .put(`/api/v1/workspace/groups/${g1.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot()] })
      .expect(200);
    const detail = set.body.data;
    // More students than seats: a warning only.
    expect(detail.seatWarnings).toEqual([expect.objectContaining({ id: s.small, seats: 10 })]);
    expect(detail.remainingSessions).toBeGreaterThan(0);
    expect(detail.upcoming).toHaveLength(8);
    for (const session of detail.upcoming) {
      expect(cairoTime(session.startsAt)).toBe('Sat 16:00');
      expect(cairoTime(session.endsAt)).toBe('Sat 17:30');
      expect(session.room).toEqual({ id: s.small, name: 'A' });
    }

    // Another teacher in the same room at an overlapping time: refused, naming the group.
    const g2 = await newGroup(
      s.center.as,
      group({ teacherUserId: s.b.id, branchId: s.branchId, roomId: s.small }),
    );
    const roomClash = await http
      .put(`/api/v1/workspace/groups/${g2.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ startMinute: 1020 })] })
      .expect(409);
    expect(roomClash.body).toMatchObject({
      code: 'SCHEDULE_CONFLICT',
      kind: 'ROOM',
      groupName: g1.name,
    });
    // The same time in the other room is fine; back to back in the same room too.
    await http
      .put(`/api/v1/workspace/groups/${g2.id}/slots`)
      .set(s.center.as)
      .send({
        slots: [
          slot({ roomId: s.large }),
          slot({ weekday: 0, startMinute: 1050, roomId: s.small }),
        ],
      })
      .expect(200);

    // The same teacher in two places at once: refused, even online.
    const g3 = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, mode: 'ONLINE', roomId: s.large }),
    );
    const g3Detail = await http
      .get(`/api/v1/workspace/groups/${g3.id}`)
      .set(s.center.as)
      .expect(200);
    expect(g3Detail.body.data.room).toBeNull();
    const teacherClash = await http
      .put(`/api/v1/workspace/groups/${g3.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ startMinute: 1000 })] })
      .expect(409);
    expect(teacherClash.body).toMatchObject({ kind: 'TEACHER', groupName: g1.name });

    // Slots of one group must not overlap; rooms must be the branch's own.
    const overlap = await http
      .put(`/api/v1/workspace/groups/${g3.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ weekday: 1 }), slot({ weekday: 1, startMinute: 1000 })] })
      .expect(400);
    expect(overlap.body.errors).toEqual([{ field: 'slots.1.startMinute', code: 'OVERLAP' }]);

    // A new teacher is checked too: moving g2 to teacher A clashes with g1 on Saturday.
    const moved = await http
      .patch(`/api/v1/workspace/groups/${g2.id}`)
      .set(s.center.as)
      .send(group({ name: g2.name, teacherUserId: s.a.id, branchId: s.branchId, roomId: s.small }))
      .expect(409);
    expect(moved.body).toMatchObject({ kind: 'TEACHER' });

    // The week's timetable, Saturday first, filtered by room.
    const week = await http
      .get('/api/v1/workspace/timetable')
      .query({ branchId: s.branchId, roomId: s.small })
      .set(s.center.as)
      .expect(200);
    expect(new Date(`${week.body.data.weekStart}T12:00:00Z`).getUTCDay()).toBe(6);
    expect(
      week.body.data.entries.every((e: { room: { id: string } }) => e.room.id === s.small),
    ).toBe(true);

    // Archiving drops the sessions to come; bringing it back makes them again.
    const archived = await http
      .post(`/api/v1/workspace/groups/${g1.id}/archive`)
      .set(s.center.as)
      .expect(200);
    expect(archived.body.data.remainingSessions).toBe(0);
    const restored = await http
      .post(`/api/v1/workspace/groups/${g1.id}/restore`)
      .set(s.center.as)
      .expect(200);
    expect(restored.body.data.remainingSessions).toBe(detail.remainingSessions);
  });

  it('lets only one of two saves at once take the same room', async () => {
    const s = await setUp();
    const g1 = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }),
    );
    const g2 = await newGroup(
      s.center.as,
      group({ teacherUserId: s.b.id, branchId: s.branchId, roomId: s.large }),
    );
    const results = await Promise.all(
      [g1, g2].map((g) =>
        http
          .put(`/api/v1/workspace/groups/${g.id}/slots`)
          .set(s.center.as)
          .send({ slots: [slot()] }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const sessions = await owner.pool.query<{ n: number }>(
      `select count(distinct group_id)::int as n from group_sessions where room_id = $1`,
      [s.large],
    );
    expect(sessions.rows[0].n).toBe(1);
  });

  it('shows a teacher their own groups and timetable only', async () => {
    const s = await setUp();
    const mine = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }),
    );
    const other = await newGroup(
      s.center.as,
      group({ teacherUserId: s.b.id, branchId: s.branchId, roomId: s.small }),
    );
    await http
      .put(`/api/v1/workspace/groups/${mine.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot()] })
      .expect(200);
    await http
      .put(`/api/v1/workspace/groups/${other.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot()] })
      .expect(200);

    const list = await http.get('/api/v1/workspace/groups').set(s.a.as).expect(200);
    expect(list.body.data.groups.map((g: { id: string }) => g.id)).toEqual([mine.id]);
    await http.get(`/api/v1/workspace/groups/${other.id}`).set(s.a.as).expect(404);
    // Even asking for another teacher's groups gives their own.
    const asked = await http
      .get('/api/v1/workspace/groups')
      .query({ teacherUserId: s.b.id })
      .set(s.a.as)
      .expect(200);
    expect(asked.body.data.groups.map((g: { id: string }) => g.id)).toEqual([mine.id]);
    const week = await http.get('/api/v1/workspace/timetable').set(s.a.as).expect(200);
    const all = await http
      .get('/api/v1/workspace/timetable')
      .query({ week: week.body.data.weekStart })
      .set(s.center.as)
      .expect(200);
    const nextWeek = new Date(`${week.body.data.weekStart}T12:00:00Z`);
    nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
    const later = await http
      .get('/api/v1/workspace/timetable')
      .query({ week: nextWeek.toISOString().slice(0, 10) })
      .set(s.a.as)
      .expect(200);
    expect(later.body.data.entries.length).toBe(1);
    expect(later.body.data.entries[0]).toMatchObject({
      groupId: mine.id,
      teacher: { userId: s.a.id },
    });
    expect(all.body.data.entries.length).toBeGreaterThanOrEqual(week.body.data.entries.length);

    // Teachers do not arrange groups.
    await http
      .post('/api/v1/workspace/groups')
      .set(s.a.as)
      .send(group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }))
      .expect(403);
  });

  it('keeps past sessions when the slots change', async () => {
    const s = await setUp();
    const g = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }),
    );
    await http
      .put(`/api/v1/workspace/groups/${g.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot()] })
      .expect(200);
    // A session held last week, as the timetable made it.
    const past = await owner.pool.query<{ id: string }>(
      `insert into group_sessions (workspace_id, group_id, slot_id, teacher_user_id, room_id, starts_at, ends_at)
       select workspace_id, group_id, slot_id, teacher_user_id, room_id,
              starts_at - interval '28 days', ends_at - interval '28 days'
       from group_sessions where group_id = $1 order by starts_at limit 1
       returning id`,
      [g.id],
    );
    const changed = await http
      .put(`/api/v1/workspace/groups/${g.id}/slots`)
      .set(s.center.as)
      .send({ slots: [slot({ weekday: 2, startMinute: 600 })] })
      .expect(200);
    for (const session of changed.body.data.upcoming) {
      expect(cairoTime(session.startsAt)).toBe('Tue 10:00');
    }
    const kept = await owner.pool.query<{ slot_id: string | null; starts_at: Date }>(
      `select slot_id, starts_at from group_sessions where id = $1`,
      [past.rows[0].id],
    );
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0].slot_id).toBeNull();
    expect(cairoTime(kept.rows[0].starts_at.toISOString())).toBe('Sat 16:00');
  });

  it('keeps each center to its own groups and rooms', async () => {
    const s = await setUp();
    const g = await newGroup(
      s.center.as,
      group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }),
    );
    const other = await approvedCenter();
    await http.get(`/api/v1/workspace/groups/${g.id}`).set(other.as).expect(404);
    const otherList = await http.get('/api/v1/workspace/groups').set(other.as).expect(200);
    expect(otherList.body.data.groups).toEqual([]);
    // Another center's branch and teacher are not its own.
    const refused = await http
      .post('/api/v1/workspace/groups')
      .set(other.as)
      .send(group({ teacherUserId: s.a.id, branchId: s.branchId, roomId: s.large }))
      .expect(400);
    expect(refused.body.errors).toEqual([{ field: 'teacherUserId', code: 'INVALID' }]);
    // A free group needs a course; a paid one a price.
    const noCourse = await http
      .post('/api/v1/workspace/groups')
      .set(s.center.as)
      .send(
        group({
          teacherUserId: s.a.id,
          branchId: s.branchId,
          roomId: s.large,
          paymentType: 'FREE_WITH_COURSE',
        }),
      )
      .expect(400);
    expect(noCourse.body.errors).toEqual([{ field: 'courseId', code: 'REQUIRED' }]);
  });

  it('shows a teacher the books of their own courses only', async () => {
    const s = await setUp();
    const theirs = await course(s.center.as, 'Mechanics');
    await http
      .put(`/api/v1/workspace/courses/${theirs.id}/teachers`)
      .set(s.center.as)
      .send({ teacherUserIds: [s.a.id] })
      .expect(200);
    const book = async (title: string) =>
      (
        await http
          .post('/api/v1/workspace/books')
          .set(s.center.as)
          .send({ title, gradeLevelId, subjectId })
          .expect(201)
      ).body.data as { id: string; version: number };
    const linked = await book('Mechanics book');
    const unlinked = await book('Optics book');
    await http
      .put(`/api/v1/workspace/books/${linked.id}`)
      .set(s.center.as)
      .send({ version: linked.version, courseIds: [theirs.id] })
      .expect(200);
    const list = await http.get('/api/v1/workspace/books').set(s.a.as).expect(200);
    expect(list.body.data.map((b: { id: string }) => b.id)).toEqual([linked.id]);
    await http.get(`/api/v1/workspace/books/${unlinked.id}`).set(s.a.as).expect(404);
    const staff = await http.get('/api/v1/workspace/books').set(s.center.as).expect(200);
    expect(staff.body.data).toHaveLength(2);
  });
});
