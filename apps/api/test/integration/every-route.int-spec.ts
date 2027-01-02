import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import sharp from 'sharp';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { type ApiRoute, apiRoutes, exampleOf } from './api-routes.js';
import { connect, type TestDatabase } from './database-helpers.js';
import { fillWorkspace, type FullWorkspace } from './full-workspace.js';

class Capture<T> {
  readonly sent: T[] = [];
  send(message: T): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

type Key = keyof FullWorkspace;

/** What the last id of each path is. The longest one that a route's path starts with counts. */
const IDS: Record<string, Key | 'device'> = {
  'workspace/access-codes/:id': 'code',
  'workspace/access/:id': 'grant',
  'workspace/assignments/:id': 'assignment',
  'workspace/assistant/conversations/:id': 'talk',
  'workspace/bookings/:id': 'booking',
  'workspace/books/:id': 'book',
  'workspace/books/:id/file/:mediaId': 'bookUpload',
  'workspace/branches/:id': 'branch',
  'workspace/center-dues/:id': 'due',
  'workspace/center-receipts/:id': 'cashReceipt',
  'workspace/center-students/:id': 'paper',
  'workspace/bundles/:id': 'bundle',
  'workspace/code-batches/:id': 'batch',
  'workspace/complaints/:id': 'complaint',
  'workspace/complaints/:id/messages/:messageId': 'complaintMessage',
  'workspace/coupons/:id': 'coupon',
  'workspace/courses/:id': 'course',
  'workspace/enrollments/:id': 'enrollment',
  'workspace/exams/:id': 'exam',
  'workspace/exams/:id/questions/:questionId': 'question',
  'workspace/faqs/:id': 'faq',
  'workspace/faqs/places/:courseId': 'course',
  'workspace/followup/:studentId': 'student',
  'workspace/gifts/:id': 'gift',
  'workspace/grading/answers/:id': 'answer',
  'workspace/group-sessions/:id': 'session',
  'workspace/group-sessions/:id/roll/:studentId': 'paper',
  'workspace/group-sessions/:id/students/:userId': 'student',
  'workspace/groups/:id': 'group',
  'workspace/hand-ins/:id': 'handIn',
  'workspace/hand-ins/files/:fileId': 'handInFile',
  'workspace/help/:id': 'help',
  'workspace/help/:id/messages/:messageId': 'helpMessage',
  'workspace/help/students/:id': 'student',
  'workspace/installments/:id': 'plan',
  'workspace/invitations/:id': 'invitation',
  'workspace/lessons/:id': 'lesson',
  'workspace/live/:id': 'live',
  'workspace/live/:id/recordings/:recordingId': 'recording',
  'workspace/live/:id/students/:userId': 'student',
  'workspace/media/:id': 'media',
  'workspace/members/:id': 'teacher',
  'workspace/question-drafts/:id': 'draft',
  'workspace/questions/:id': 'bankQuestion',
  'workspace/receipts/:id': 'receipt',
  'workspace/referrals/:id': 'referral',
  'workspace/reply-drafts/:ticketId': 'help',
  'workspace/results/exams/:id': 'exam',
  'workspace/results/students/:id': 'student',
  'workspace/reviews/:id': 'review',
  'workspace/roles/:id': 'role',
  'workspace/rooms/:id': 'room',
  'workspace/saved-replies/:id': 'savedReply',
  'workspace/students/:id': 'student',
  'workspace/students/:id/courses/:courseId': 'course',
  'workspace/students/:id/notes/:noteId': 'note',
  'workspace/students/:studentId': 'student',
  'workspace/students/:studentId/devices/:deviceId': 'device',
  'workspace/teachers/:memberId': 'teacher',
  'workspace/teachers/invitations/:id': 'invitation',
  'workspace/transfer-accounts/:id': 'account',
  'workspace/units/:id': 'unit',
  'workspace/waitlist/:id': 'waiting',
};

/** The same for what a signed-in person asks for outside a workspace. */
const PERSONAL_IDS: Record<string, Key> = {
  'family/children/:id': 'student',
  'family/parents/:id': 'parent',
  'learn/bookings/:id': 'booking',
  'learn/group-offers/:id': 'waiting',
  'learn/payments/:id': 'receipt',
  'learn/t/:slug/assignments/:id': 'assignment',
  'learn/t/:slug/assignments/:id/files/:fileId': 'handInFile',
  'learn/t/:slug/attempts/:id': 'openAttempt',
  'learn/t/:slug/attempts/:id/result': 'attempt',
  'learn/t/:slug/books/:id': 'book',
  'learn/t/:slug/bundles/:id': 'bundle',
  'learn/t/:slug/courses/:id': 'course',
  'learn/t/:slug/exams/:id': 'exam',
  'learn/t/:slug/groups/:groupId': 'group',
  'learn/t/:slug/groups/:groupId/live/:id': 'session',
  'learn/t/:slug/lessons/:id': 'lesson',
  'learn/t/:slug/lessons/:lessonId': 'lesson',
  'learn/t/:slug/lessons/:lessonId/assistant/questions/:id': 'talkQuestion',
  'learn/t/:slug/live/:id': 'live',
  'learn/t/:slug/media/:id': 'media',
  'learn/t/:slug/sessions/:id': 'watch',
  'me/complaints/:id': 'complaint',
  'me/complaints/:id/messages/:messageId': 'complaintMessage',
  'me/help/:id': 'help',
  'me/help/:id/messages/:messageId': 'helpMessage',
  'me/invitations/:id': 'invitation',
  'me/notifications/:id': 'notification',
};

/** What an id inside a body is, by the name of its field. */
const FIELDS: Record<string, Key> = {
  accountId: 'account',
  afterMediaId: 'media',
  alertIds: 'alert',
  branchId: 'branch',
  childId: 'student',
  conversationId: 'talk',
  courseId: 'course',
  courseIds: 'course',
  gradeLevelId: 'grade',
  gradeLevelIds: 'grade',
  groupId: 'otherGroup',
  hidden: 'teacher',
  id: 'course',
  ids: 'notification',
  itemId: 'question',
  lessonId: 'lesson',
  lessonIds: 'lesson',
  makeupForId: 'session',
  optionIds: 'question',
  order: 'teacher',
  questionId: 'question',
  questionIds: 'bankQuestion',
  roleIds: 'role',
  roomId: 'room',
  studentId: 'student',
  subjectId: 'subject',
  subjectIds: 'subject',
  targetId: 'course',
  teacherUserId: 'owner',
  teacherUserIds: 'owner',
  toGroupId: 'otherGroup',
  unitId: 'unit',
  userId: 'owner',
};
/** Grades and subjects belong to the platform, not to a workspace. */
const EVERYONES = ['gradeLevelId', 'gradeLevelIds', 'subjectId', 'subjectIds'];

const PHONE = { phone: '01000000009' };
const PDF = { kind: 'DOCUMENT', fileName: 'a.pdf', sizeBytes: 1000 };
const ESSAY = { kind: 'ESSAY', options: undefined, answer: undefined };
const ONCE = { installments: null };
/** A Cairo day soon, for the routes that change a day's sessions (M5.7). */
const SOON = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
  new Date(Date.now() + 2 * 86_400_000),
);
/** Where a rule between two fields refuses the body made from the schema. */
const BODIES: Record<string, Record<string, unknown>> = {
  'PATCH workspace/branches/:id': { ...PHONE, mapUrl: undefined },
  'PATCH workspace/exams/:id': { closesAt: null },
  'POST workspace/books/:id/file': PDF,
  'POST workspace/exams/:id/extra-attempts': { closesAt: null },
  'POST workspace/exams/:id/questions': ESSAY,
  'POST workspace/groups/:id/students': PHONE,
  'POST workspace/groups/:id/waitlist': PHONE,
  'POST workspace/groups/:id/sessions': { date: SOON, startMinute: 600 },
  'POST workspace/branches/:id/day/cancel': { date: SOON },
  'POST workspace/lessons/:id/media': PDF,
  'POST workspace/question-drafts/:id/accept': ESSAY,
  'POST learn/t/:slug/payments': { reference: '123456789012', sender: '01012345678' },
  'PUT workspace/books/:id/price': ONCE,
  'PUT workspace/bundles/:id': ONCE,
  'PUT workspace/courses/:id/price': ONCE,
  'PUT workspace/exams/:id/questions/:questionId': ESSAY,
  'PUT workspace/lessons/:id/release': { releaseAt: undefined },
  'PUT workspace/questions/:id': ESSAY,
  'PUT workspace/transfer-accounts/:id': { account: 'someone@instapay' },
  'POST workspace/access': { identifier: 'someone@example.com' },
  'POST workspace/bundles': ONCE,
};

/** What the few routes that need something in the query are asked with. */
const QUERIES: Record<string, (ids: Record<string, string>) => string> = {
  'DELETE workspace/books/:id/price': () => 'version=1',
  'DELETE workspace/courses/:id/price': () => 'version=1',
  'GET learn/t/:slug/faqs': (ids) => `courseId=${ids.course}`,
  'GET workspace/branches/:id/day': () => `date=${SOON}`,
  'GET learn/t/:slug/books/:id/pages/:number': (ids) => `file=${ids.media}`,
};

/** Everything anybody may ask for without signing in. A route added here is a decision. */
const OPEN = [
  'GET health',
  'GET health/ready',
  'GET health/worker',
  'GET me/data/:token',
  'GET media/local/file/:token',
  'GET media/local/upload/:token',
  'GET public/centers/:slug',
  'GET public/centers/:slug/places',
  'GET public/explore',
  'GET public/photos/:workspaceId/:file',
  'GET public/platform',
  'GET public/teachers/:slug',
  'GET public/teachers/:slug/books/:id',
  'GET public/teachers/:slug/books/:id/sample',
  'GET public/teachers/:slug/bundles/:id',
  'GET public/teachers/:slug/courses/:id',
  'GET public/teachers/:slug/courses/:id/reviews',
  'GET taxonomy',
  'POST auth/login',
  'POST auth/logout',
  'POST auth/otp/resend',
  'POST auth/otp/verify',
  'POST auth/password/forgot',
  'POST auth/password/reset',
  'POST auth/refresh',
  'POST auth/register',
  'PUT media/local/upload/:token',
];

/** Lists of a student's things here: for a student of somewhere else they are empty, not a 404. */
const EMPTY_LISTS = [
  'GET workspace/help/students/:id',
  'GET workspace/results/students/:id',
  'GET workspace/students/:id/extra-attempts',
];

/** Closes the alerts among the ids that are its own: none of these are, so nothing happens. */
const NOTHING_DONE = ['POST workspace/followup/:studentId/alerts/close'];

/** These need a real book file or a finished week, which the tests of those pages have. */
const NOT_SEEDED = [
  'GET family/children/:id/weeks/:from',
  'GET learn/t/:slug/books/:id/pages/:number',
  'GET learn/t/:slug/books/:id/read',
];

/** Says what a signed-in student holds; "nothing" is `null`, whatever the id. */
const HOLDS = ['GET learn/t/:slug/books/:id/access', 'GET learn/t/:slug/courses/:id/access'];

/**
 * What a student who holds nothing at a teacher is still told there, because the teacher's page is
 * open to every student: what is on sale, and that the rest is locked.
 */
const SHOP: Record<string, string> = {
  'GET learn/t/:slug/assignments/:id': '200',
  'GET learn/t/:slug/books/:id/access': '200',
  'GET learn/t/:slug/books/:id/checkout': '200',
  'GET learn/t/:slug/books/:id/pages/:number': '403 BOOK_LOCKED',
  'GET learn/t/:slug/books/:id/read': '403 BOOK_LOCKED',
  'GET learn/t/:slug/bundles/:id/checkout': '200',
  'GET learn/t/:slug/courses/:id/access': '200',
  'GET learn/t/:slug/courses/:id/checkout': '200',
  'GET learn/t/:slug/courses/:id/review': '200',
  'GET learn/t/:slug/exams/:id': '200',
  'GET learn/t/:slug/lessons/:id': '403 LESSON_LOCKED',
  'GET learn/t/:slug/lessons/:lessonId/assistant': '403 LESSON_LOCKED',
  'GET learn/t/:slug/live/:id': '200',
  'GET learn/t/:slug/media/:id/url': '403 LESSON_LOCKED',
  'POST learn/t/:slug/assignments/:id/hand-in': '403 ASSIGNMENT_LOCKED',
  'POST learn/t/:slug/exams/:id/attempts': '403 EXAM_LOCKED',
  'POST learn/t/:slug/lessons/:id/complete': '403 LESSON_LOCKED',
  'POST learn/t/:slug/lessons/:lessonId/assistant/questions': '403 LESSON_LOCKED',
  'POST learn/t/:slug/lessons/:lessonId/assistant/questions/:id/pass': '403 LESSON_LOCKED',
  'POST learn/t/:slug/lessons/:lessonId/assistant/questions/:id/report': '403 LESSON_LOCKED',
  'POST learn/t/:slug/live/:id/join': '403 LIVE_LOCKED',
  'POST learn/t/:slug/payments': '409 PAYMENT_NOT_OFFERED',
  'PUT learn/t/:slug/books/:id/position': '403 BOOK_LOCKED',
  'PUT learn/t/:slug/courses/:id/review': '403 REVIEW_NOT_ALLOWED',
  'PUT learn/t/:slug/live/:id/hand': '403 LIVE_LOCKED',
};

const PASSWORD = 'kitab-el-fizya-2026';
let counter = 0;

/**
 * M12.1 (D126): the promise that nobody reaches another workspace, asked of every route the API has.
 * The routes are read from the running app, and one this file does not know fails here.
 */
describe('every route of the API', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let owner: TestDatabase;
  let routes: ApiRoute[];
  let picture: Buffer;
  const otp = new Capture<OtpMessage>();

  interface Place {
    id: string;
    slug: string;
    token: string;
    headers: Record<string, string>;
    has: FullWorkspace & { device: string };
    studentToken: string;
    parentToken: string;
  }
  let mine: Place;
  let theirs: Place;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
      AI_MODE: 'sample',
      AI_STUDENT_ASSISTANT: 'on',
      SAFETY_EMAIL: 'safety@example.com',
      LIVEKIT_URL: 'ws://127.0.0.1:7880',
      LIVEKIT_API_KEY: 'devkey',
      LIVEKIT_API_SECRET: 'secret-of-the-integration-tests-0123',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(new Capture())
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
    routes = apiRoutes(app);
    picture = await sharp({ create: { width: 400, height: 560, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    await quiet();
    mine = await place('mine');
    theirs = await place('theirs');
    await quiet();
  }, 60_000);

  afterAll(async () => {
    for (const name of ['AI_STUDENT_ASSISTANT', 'SAFETY_EMAIL', 'AI_MODE'])
      delete process.env[name];
    for (const name of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'])
      delete process.env[name];
    await app.close();
    await owner.pool.end();
  });

  /** Forgets the counts of tries, so none of the answers below is "too many". */
  const quiet = () => app.get(RedisService).client.flushall();

  async function signUp(accountType: 'STUDENT' | 'TEACHER' | 'PARENT') {
    const n = ++counter;
    const identifier = `user${n}.routes@example.com`;
    const device = { id: `routes-device-${n}-${'z'.repeat(16)}`, platform: 'WEB', label: 'One' };
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `User ${n}`,
        identifier,
        password: PASSWORD,
        locale: 'ar',
        acceptTerms: true,
        accountType,
        device,
      })
      .expect(201);
    const code = otp.sent.findLast((m) => m.destination === identifier)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device })
      .expect(200);
    return {
      token: verified.body.data.accessToken as string,
      userId: verified.body.data.user.id as string,
    };
  }

  /** An approved workspace on a paid plan, with one of everything. */
  async function place(name: string): Promise<Place> {
    const [teacher, assistant, student, parent] = [
      await signUp('TEACHER'),
      await signUp('STUDENT'),
      await signUp('STUDENT'),
      await signUp('PARENT'),
    ];
    const slug = `routes-${name}`;
    const res = await http
      .post('/api/v1/teacher-application')
      .set('Authorization', `Bearer ${teacher.token}`)
      .send({ workspaceName: `Physics, ${name}`, slug })
      .expect(201);
    const id = res.body.data.workspace.id as string;
    // A center, so that its teachers can be asked for too.
    await owner.pool.query(
      `update workspaces set status = 'ACTIVE', type = 'CENTER' where id = $1`,
      [id],
    );
    await owner.pool.query(`
      insert into platform_plans (code, name_ar, name_en) values ('ROUTES', 'فريق', 'Team')
      on conflict (code) do nothing`);
    await owner.pool.query(`
      insert into platform_plan_versions (plan_id, version, max_students, max_storage_gb, max_assistants)
      select id, 1, 1000, 100, 50 from platform_plans where code = 'ROUTES'
      on conflict do nothing`);
    await owner.pool.query(
      `insert into workspace_subscriptions (workspace_id, plan_version_id, starts_at, ends_at)
       select $1, v.id, now(), now() + interval '1 month'
       from platform_plan_versions v join platform_plans p on p.id = v.plan_id where p.code = 'ROUTES'`,
      [id],
    );
    await owner.pool.query(
      `insert into student_guardians (student_user_id, guardian_user_id) values ($1, $2)`,
      [student.userId, parent.userId],
    );
    const has = await fillWorkspace(owner.pool, id, {
      owner: teacher.userId,
      assistant: assistant.userId,
      student: student.userId,
      parent: parent.userId,
    });
    const device = (
      await owner.pool.query<{ id: string }>(`select id from user_devices where user_id = $1`, [
        student.userId,
      ])
    ).rows[0].id;
    return {
      id,
      slug,
      token: teacher.token,
      headers: { Authorization: `Bearer ${teacher.token}`, 'X-Workspace-Id': id },
      has: { ...has, device },
      studentToken: student.token,
      parentToken: parent.token,
    };
  }

  const nameOf = (r: ApiRoute) => `${r.method.toUpperCase()} ${r.path}`;
  const idAt = (path: string): Key | 'device' | undefined => IDS[path] ?? PERSONAL_IDS[path];

  type Ids = Record<string, string>;
  /** The path with every id in it taken from `ids`; an id this file does not know is an error. */
  function fill(r: ApiRoute, ids: Ids, slug = theirs.slug): string {
    const parts = r.path.split('/');
    const done = parts.map((part, i) => {
      if (!part.startsWith(':')) return part;
      if (part === ':number') return '1';
      if (part === ':slug') return slug;
      if (part === ':from') return '2026-12-26';
      const own = parts.at(-1)!.startsWith(':') ? undefined : idAt(r.path);
      const key = own ?? idAt(parts.slice(0, i + 1).join('/'));
      if (!key) throw new Error(`Say in this file what ${part} is in ${nameOf(r)}`);
      return ids[key];
    });
    const query = QUERIES[nameOf(r)]?.(ids);
    return `/api/v1/${done.join('/')}${query ? `?${query}` : ''}`;
  }

  /** A body the route accepts; `ids` gives the ids in it. Also says which fields took one. */
  function bodyOf(r: ApiRoute, ids: Ids) {
    const fields: string[] = [];
    if (!r.body) return { body: undefined, fields };
    const body = exampleOf(r.body, (field, parent) => {
      const key = FIELDS[field];
      if (!key) throw new Error(`Say in this file what ${field} is in the body of ${nameOf(r)}`);
      fields.push(field);
      if (r.path.endsWith('/outline') && field === 'id') return ids.unit;
      return parent.kind === 'BOOK' ? ids.book : ids[key];
    }) as Record<string, unknown>;
    const change = { ...BODIES[nameOf(r)] };
    if (r.path === 'workspace/bundles/:id' || r.path === 'workspace/bundles')
      change.items = [
        { kind: 'COURSE', id: ids.course },
        { kind: 'BOOK', id: ids.book },
      ];
    if (r.path.endsWith('/slots'))
      change.slots = [{ weekday: 1, startMinute: 600, durationMinutes: 60, roomId: ids.room }];
    return { body: { ...body, ...change }, fields };
  }

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  let asked = 0;
  async function ask(r: ApiRoute, path: string, headers: Record<string, string>, body?: object) {
    if (++asked % 15 === 0) await quiet();
    let call = http[r.method](path).set(headers);
    if (r.file) {
      for (const [name, value] of Object.entries(body ?? {}))
        call = call.field(name, String(value));
      call = call.attach(r.path.endsWith('/payments') ? 'receipt' : 'picture', picture, 'a.png');
    } else if (r.path.endsWith('/hand-in')) call = call.attach('files', picture, 'a.png');
    else if (r.method === 'put' && /\/(cover|image)$/.test(r.path))
      call = call.set('Content-Type', 'image/png').send(picture);
    else if (body) call = call.send(body);
    const res = await call;
    const answer = res.body as { code?: string; data?: unknown; errors?: { field: string }[] };
    return {
      status: res.status,
      code: answer.code,
      data: answer.data,
      said: `${res.status} ${answer.code ?? ''}`.trim(),
      wrong: answer.errors?.map((e) => e.field) ?? [],
    };
  }

  /** Every row of a workspace, table by table, as one short text each. */
  async function rowsOf(workspaceId: string) {
    const tables = await owner.pool.query<{ name: string }>(
      `select c.table_name as name from information_schema.columns c
       join information_schema.tables t using (table_schema, table_name)
       where c.table_schema = 'public' and c.column_name = 'workspace_id' and t.table_type = 'BASE TABLE'
       order by 1`,
    );
    const rows: Record<string, string> = {};
    for (const { name } of tables.rows) {
      const found = await owner.pool.query<{ sum: string }>(
        `select count(*) || ' ' || coalesce(md5(string_agg(t::text, '|' order by t::text)), '') as sum
         from ${name} t where workspace_id = $1`,
        [workspaceId],
      );
      rows[name] = found.rows[0].sum;
    }
    return rows;
  }

  const behind = (door: ApiRoute['door']) => routes.filter((r) => r.door === door);
  const withIds = (door: ApiRoute['door']) => behind(door).filter((r) => r.path.includes(':'));
  const nobody = new Proxy({}, { get: () => randomUUID() }) as Ids;

  it('is open to anybody only where it is meant to be', async () => {
    expect(behind('PUBLIC').map(nameOf).sort()).toEqual([...OPEN].sort());
    const wrong: string[] = [];
    for (const r of routes.filter((one) => one.door !== 'PUBLIC')) {
      const path = `/api/v1/${r.path.replace(/:\w+/g, () => randomUUID())}`;
      const { said } = await ask(r, path, {});
      if (said !== '401 UNAUTHENTICATED') wrong.push(`${nameOf(r)}: ${said}`);
    }
    expect(wrong).toEqual([]);
  });

  it('knows no workspace to somebody who is not in its team', async () => {
    expect(behind('WORKSPACE').length).toBeGreaterThan(200);
    const wrong: string[] = [];
    for (const r of behind('WORKSPACE')) {
      const path = fill(r, theirs.has);
      for (const token of [mine.token, theirs.studentToken]) {
        const { said } = await ask(r, path, { ...as(token), 'X-Workspace-Id': theirs.id });
        if (said !== '404 WORKSPACE_NOT_FOUND') wrong.push(`${nameOf(r)}: ${said}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('keeps the platform team doors shut to a teacher', async () => {
    const wrong: string[] = [];
    for (const r of behind('ADMIN')) {
      const path = `/api/v1/${r.path.replace(/:\w+/g, () => randomUUID())}`;
      const { said } = await ask(r, path, mine.headers);
      // Not even told that there is a door.
      if (said !== '404 NOT_FOUND') wrong.push(`${nameOf(r)}: ${said}`);
    }
    expect(wrong).toEqual([]);
  });

  // Without this, the 404s of the next tests could be for things that are not there at all.
  it('gives a workspace its own things', async () => {
    const wrong: string[] = [];
    for (const r of withIds('WORKSPACE').filter(
      (one) => one.method === 'get' && !NOT_SEEDED.includes(nameOf(one)),
    )) {
      const { status, said } = await ask(r, fill(r, theirs.has), theirs.headers);
      if (status !== 200) wrong.push(`${nameOf(r)}: ${said}`);
    }
    for (const r of withIds('SIGNED_IN').filter(
      (one) => one.method === 'get' && !NOT_SEEDED.includes(nameOf(one)),
    )) {
      const token = r.path.startsWith('family/') ? theirs.parentToken : theirs.studentToken;
      const { status, said } = await ask(r, fill(r, theirs.has), as(token));
      if (status !== 200) wrong.push(`${nameOf(r)}: ${said}`);
    }
    expect(wrong).toEqual([]);
  });

  it("answers another workspace's id in the address like one that never was", async () => {
    const before = await rowsOf(theirs.id);
    const wrong: string[] = [];
    for (const r of withIds('WORKSPACE')) {
      const { body } = bodyOf(r, mine.has);
      const real = await ask(r, fill(r, theirs.has), mine.headers, body);
      const none = await ask(r, fill(r, nobody), mine.headers, body);
      const empty = EMPTY_LISTS.includes(nameOf(r)) && JSON.stringify(real.data) === '[]';
      if ((real.status !== 404 && !empty) || real.said !== none.said)
        wrong.push(`${nameOf(r)}: ${real.said} ${real.wrong.join()}, and ${none.said}`);
    }
    expect(wrong).toEqual([]);
    expect(await rowsOf(theirs.id)).toEqual(before);
  });

  it("does not take another workspace's id inside a body", async () => {
    const before = await rowsOf(theirs.id);
    const wrong: string[] = [];
    let tried = 0;
    for (const r of behind('WORKSPACE')) {
      const { body, fields } = bodyOf(r, theirs.has);
      const foreign = fields.filter((f) => !EVERYONES.includes(f));
      if (foreign.length === 0) continue;
      tried++;
      const { status, said, wrong: refused } = await ask(r, fill(r, mine.has), mine.headers, body);
      // A refused form must be refused for the id, not for something else in it.
      const forTheId = refused.some((f) => f.split('.').some((part) => foreign.includes(part)));
      if (NOTHING_DONE.includes(nameOf(r))) continue;
      if (status < 400 || (status === 400 && !forTheId))
        wrong.push(`${nameOf(r)}: ${said} ${refused.join()}`);
    }
    expect(tried).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
    expect(await rowsOf(theirs.id)).toEqual(before);
  });

  it("keeps a student out of another student's things and another teacher's page", async () => {
    const before = await rowsOf(theirs.id);
    const wrong: string[] = [];
    const told: Record<string, string> = {};
    for (const r of withIds('SIGNED_IN')) {
      const { body } = bodyOf(r, theirs.has);
      const there = await ask(r, fill(r, theirs.has), as(mine.studentToken), body);
      if (there.status !== 404) told[nameOf(r)] = there.said;
      if (!r.path.includes(':slug')) continue;
      const here = await ask(r, fill(r, theirs.has, mine.slug), as(mine.studentToken), body);
      const holdsNothing = HOLDS.includes(nameOf(r)) && here.data === null;
      if (here.status !== 404 && !holdsNothing)
        wrong.push(`${nameOf(r)}: ${here.said} ${here.wrong.join()}`);
    }
    expect(wrong).toEqual([]);
    expect(told).toEqual(SHOP);
    expect(await rowsOf(theirs.id)).toEqual(before);
  });
});
