import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ALL_PERMISSIONS, PRESET_ROLES } from '@edu/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { MAIL_SENDER, type MailMessage } from '../../src/common/mail/mail-sender.js';
import { RedisService } from '../../src/redis/redis.service.js';
import {
  OTP_SENDER,
  type OtpMessage,
} from '../../src/modules/identity/application/otp-sender.port.js';
import { connect, type TestDatabase } from './database-helpers.js';

// Teacher onboarding, staff permissions, invitations and supervision over HTTP (D65–D67).

class Capture<T extends { destination?: string; to?: string }> {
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
  id: `ws-device-${n}-${'y'.repeat(16)}`,
  platform: 'ANDROID',
  label: `Device ${n}`,
});

describe('workspaces', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let otp: Capture<OtpMessage>;
  let mail: Capture<MailMessage>;
  let owner: TestDatabase;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: inject('appDatabaseUrl'),
      REDIS_URL: inject('redisUrl'),
      JWT_SECRET: 'integration-test-jwt-secret-0123456789',
      OTP_PEPPER: 'integration-test-otp-pepper-0123456789',
      DATA_ENCRYPTION_KEY: 'integration-test-data-key-0123456789',
      COOKIE_SECURE: 'false',
    });
    otp = new Capture<OtpMessage>();
    mail = new Capture<MailMessage>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OTP_SENDER)
      .useValue(otp)
      .overrideProvider(MAIL_SENDER)
      .useValue(mail)
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    http = request(app.getHttpServer());
    owner = connect(inject('ownerDatabaseUrl'));
  });

  afterAll(async () => {
    await app.close();
    await owner.pool.end();
  });

  beforeEach(async () => {
    await app.get(RedisService).client.flushall();
  });

  /** Registers and verifies an account; returns its access token and user id. */
  async function signUp(kind: 'email' | 'phone', accountType: 'STUDENT' | 'TEACHER' = 'STUDENT') {
    const n = next();
    const identifier =
      kind === 'email' ? `user${n}.ws@example.com` : `011${String(n).padStart(8, '0')}`;
    const destination = kind === 'email' ? identifier : `+2011${String(n).padStart(8, '0')}`;
    const reg = await http
      .post('/api/v1/auth/register')
      .send({
        fullName: `User ${n}`,
        identifier,
        password: PASSWORD,
        locale: 'en',
        acceptTerms: true,
        accountType,
        device: device(n),
      })
      .expect(201);
    const code = otp.sent.findLast((m) => m.destination === destination)!.code;
    const verified = await http
      .post('/api/v1/auth/otp/verify')
      .send({ verificationId: reg.body.data.challenge.verificationId, code, device: device(n) })
      .expect(200);
    return {
      email: kind === 'email' ? identifier : null,
      token: verified.body.data.accessToken as string,
      refreshToken: verified.body.data.refreshToken as string | undefined,
      userId: verified.body.data.user.id as string,
    };
  }

  const as = (token: string, workspaceId?: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (workspaceId) headers['X-Workspace-Id'] = workspaceId;
    return headers;
  };

  async function applyAsTeacher() {
    const teacher = await signUp('email', 'TEACHER');
    const slug = `teacher-${next()}`;
    const res = await http
      .post('/api/v1/teacher-application')
      .set(as(teacher.token))
      .send({ workspaceName: 'Physics with Mr. Hany', slug })
      .expect(201);
    return { teacher, workspaceId: res.body.data.workspace.id as string, slug };
  }

  /** Stands in for the admin approval of M0.5. */
  async function approve(workspaceId: string) {
    await owner.pool.query(`update workspaces set status = 'ACTIVE' where id = $1`, [workspaceId]);
    // A roomy plan, so these tests are not limited by the trial's single assistant.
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
  }

  async function roleId(token: string, workspaceId: string, presetKey: string) {
    const roles = await http.get('/api/v1/workspace/roles').set(as(token, workspaceId)).expect(200);
    return (roles.body.data as { id: string; presetKey: string }[]).find(
      (r) => r.presetKey === presetKey,
    )!.id;
  }

  /** Invites a new email account and accepts; returns the assistant. */
  async function addAssistant(
    ownerToken: string,
    workspaceId: string,
    roleIds: string[],
    extra: string[] = [],
  ) {
    const assistant = await signUp('email');
    await http
      .post('/api/v1/workspace/invitations')
      .set(as(ownerToken, workspaceId))
      .send({ email: assistant.email, roleIds, extraPermissions: extra })
      .expect(201);
    const list = await http.get('/api/v1/me/invitations').set(as(assistant.token)).expect(200);
    const invitation = (list.body.data as { id: string; workspace: { id: string } }[]).find(
      (i) => i.workspace.id === workspaceId,
    )!;
    await http
      .post(`/api/v1/me/invitations/${invitation.id}/accept`)
      .set(as(assistant.token))
      .expect(200);
    const members = await owner.pool.query<{ id: string }>(
      `select id from workspace_members where workspace_id = $1 and user_id = $2 and status = 'ACTIVE'`,
      [workspaceId, assistant.userId],
    );
    return { ...assistant, memberId: members.rows[0].id };
  }

  describe('teacher application', () => {
    it('requires an email to register as a teacher', async () => {
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          fullName: 'No Email',
          identifier: '01199999999',
          password: PASSWORD,
          locale: 'ar',
          acceptTerms: true,
          accountType: 'TEACHER',
          device: device(0),
        })
        .expect(400);
      expect(res.body.errors).toContainEqual({ field: 'identifier', code: 'EMAIL_REQUIRED' });
    });

    it('refuses an application from an account without a verified email', async () => {
      const student = await signUp('phone');
      const res = await http
        .post('/api/v1/teacher-application')
        .set(as(student.token))
        .send({ workspaceName: 'My classes', slug: `phone-${next()}` })
        .expect(403);
      expect(res.body.code).toBe('TEACHER_EMAIL_REQUIRED');
    });

    it('creates a pending workspace with preset roles; nothing works before approval', async () => {
      const { teacher, workspaceId, slug } = await applyAsTeacher();

      const mine = await http.get('/api/v1/teacher-application').set(as(teacher.token)).expect(200);
      expect(mine.body.data.workspace).toMatchObject({
        id: workspaceId,
        slug,
        status: 'PENDING_APPROVAL',
        isOwner: true,
      });

      const list = await http.get('/api/v1/me/workspaces').set(as(teacher.token)).expect(200);
      expect(list.body.data).toEqual([
        expect.objectContaining({ id: workspaceId, status: 'PENDING_APPROVAL' }),
      ]);

      const blocked = await http
        .get('/api/v1/workspace/roles')
        .set(as(teacher.token, workspaceId))
        .expect(403);
      expect(blocked.body.code).toBe('WORKSPACE_PENDING_APPROVAL');

      const again = await http
        .post('/api/v1/teacher-application')
        .set(as(teacher.token))
        .send({ workspaceName: 'Second', slug: `second-${next()}` })
        .expect(409);
      expect(again.body.code).toBe('TEACHER_WORKSPACE_EXISTS');

      const me = await http.get('/api/v1/me').set(as(teacher.token)).expect(200);
      expect(me.body.data.roles).toContain('TEACHER');

      await approve(workspaceId);
      const roles = await http
        .get('/api/v1/workspace/roles')
        .set(as(teacher.token, workspaceId))
        .expect(200);
      // Catalog order: the manual test file relies on it (SUPPORT first, SUPERVISOR last).
      expect(roles.body.data.map((r: { presetKey: string }) => r.presetKey)).toEqual(
        Object.keys(PRESET_ROLES),
      );
    });

    it('keeps slugs unique and reports availability', async () => {
      const first = await applyAsTeacher();
      const other = await signUp('email', 'TEACHER');
      const taken = await http
        .post('/api/v1/teacher-application')
        .set(as(other.token))
        .send({ workspaceName: 'Copy', slug: first.slug })
        .expect(409);
      expect(taken.body.code).toBe('SLUG_TAKEN');

      const check = (slug: string) =>
        http
          .get('/api/v1/workspaces/slug-availability')
          .query({ slug })
          .set(as(other.token))
          .expect(200);
      expect((await check(first.slug)).body.data).toMatchObject({
        available: false,
        reason: 'TAKEN',
      });
      expect((await check('admin')).body.data).toMatchObject({
        available: false,
        reason: 'SLUG_RESERVED',
      });
      expect((await check(`free-${next()}`)).body.data).toMatchObject({
        available: true,
        reason: null,
      });
      // The owner's own slug counts as available for their edits.
      const own = await http
        .get('/api/v1/workspaces/slug-availability')
        .query({ slug: first.slug })
        .set(as(first.teacher.token))
        .expect(200);
      expect(own.body.data.available).toBe(true);
    });

    it('lets a rejected application be fixed and resubmitted', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await owner.pool.query(
        `update workspaces set status = 'REJECTED', rejection_reason = 'Name unclear' where id = $1`,
        [workspaceId],
      );
      const res = await http
        .patch('/api/v1/teacher-application')
        .set(as(teacher.token))
        .send({
          workspaceName: 'Physics — Hany Adel',
          slug: `fixed-${next()}`,
          phone: '01012345678',
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        workspace: {
          status: 'PENDING_APPROVAL',
          rejectionReason: null,
          name: 'Physics — Hany Adel',
        },
        contactPhone: '+201012345678',
      });

      await approve(workspaceId);
      const locked = await http
        .patch('/api/v1/teacher-application')
        .set(as(teacher.token))
        .send({ workspaceName: 'Renamed', slug: `again-${next()}` })
        .expect(409);
      expect(locked.body.code).toBe('APPLICATION_NOT_EDITABLE');
    });
  });

  describe('access', () => {
    it('gives the owner every permission and hides other workspaces', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const access = await http
        .get('/api/v1/workspace')
        .set(as(teacher.token, workspaceId))
        .expect(200);
      expect(access.body.data.permissions).toHaveLength(ALL_PERMISSIONS.length);

      const stranger = await signUp('email');
      const hidden = await http
        .get('/api/v1/workspace')
        .set(as(stranger.token, workspaceId))
        .expect(404);
      expect(hidden.body.code).toBe('WORKSPACE_NOT_FOUND');
      const missing = await http.get('/api/v1/workspace').set(as(stranger.token)).expect(400);
      expect(missing.body.code).toBe('WORKSPACE_REQUIRED');
    });

    it('limits an assistant to the permissions of their roles', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const support = await roleId(teacher.token, workspaceId, 'SUPPORT');
      const assistant = await addAssistant(teacher.token, workspaceId, [support]);

      expect(mail.sent.at(-1)).toMatchObject({ to: assistant.email });
      const access = await http
        .get('/api/v1/workspace')
        .set(as(assistant.token, workspaceId))
        .expect(200);
      expect(access.body.data.permissions.sort()).toEqual([...PRESET_ROLES.SUPPORT].sort());

      const denied = await http
        .get('/api/v1/workspace/members')
        .set(as(assistant.token, workspaceId))
        .expect(403);
      expect(denied.body).toMatchObject({ code: 'PERMISSION_DENIED', missing: ['members.view'] });

      const me = await http.get('/api/v1/me').set(as(assistant.token)).expect(200);
      expect(me.body.data.roles).toContain('ASSISTANT');
    });

    it('combines several roles and extra permissions', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const ids = [
        await roleId(teacher.token, workspaceId, 'SUPPORT'),
        await roleId(teacher.token, workspaceId, 'GRADING'),
      ];
      const assistant = await addAssistant(teacher.token, workspaceId, ids, ['reports.view']);
      const access = await http
        .get('/api/v1/workspace')
        .set(as(assistant.token, workspaceId))
        .expect(200);
      expect(access.body.data.permissions).toEqual(
        expect.arrayContaining(['support.ticket.reply', 'assessment.grade', 'reports.view']),
      );
    });

    it('applies access changes immediately and blocks escalation', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const support = await roleId(teacher.token, workspaceId, 'SUPPORT');
      const finance = await roleId(teacher.token, workspaceId, 'FINANCE');
      const assistant = await addAssistant(teacher.token, workspaceId, [support]);
      const asAssistant = as(assistant.token, workspaceId);

      // Cached access is replaced as soon as the owner changes it.
      await http.get('/api/v1/workspace').set(asAssistant).expect(200);
      await http
        .patch(`/api/v1/workspace/members/${assistant.memberId}`)
        .set(as(teacher.token, workspaceId))
        .send({
          roleIds: [support],
          extraPermissions: ['members.view', 'members.invite', 'members.edit', 'roles.manage'],
        })
        .expect(200);
      await http.get('/api/v1/workspace/members').set(asAssistant).expect(200);

      const grant = await http
        .post('/api/v1/workspace/invitations')
        .set(asAssistant)
        .send({ email: `x${next()}@example.com`, roleIds: [finance], extraPermissions: [] })
        .expect(403);
      expect(grant.body.code).toBe('CANNOT_GRANT_UNHELD_PERMISSION');

      const role = await http
        .post('/api/v1/workspace/roles')
        .set(asAssistant)
        .send({ name: 'Refunds', permissions: ['commerce.refund'] })
        .expect(403);
      expect(role.body.code).toBe('CANNOT_GRANT_UNHELD_PERMISSION');

      const ownerMember = await http.get('/api/v1/workspace/members').set(asAssistant).expect(200);
      const ownerId = (ownerMember.body.data as { id: string; isOwner: boolean }[]).find(
        (m) => m.isOwner,
      )!.id;
      const immutable = await http
        .patch(`/api/v1/workspace/members/${ownerId}`)
        .set(asAssistant)
        .send({ roleIds: [], extraPermissions: [] })
        .expect(403);
      expect(immutable.body.code).toBe('OWNER_IMMUTABLE');

      // Owner-only permissions cannot be granted at all.
      await http
        .patch(`/api/v1/workspace/members/${assistant.memberId}`)
        .set(as(teacher.token, workspaceId))
        .send({ roleIds: [], extraPermissions: ['billing.manage'] })
        .expect(400);

      await http
        .delete(`/api/v1/workspace/members/${assistant.memberId}`)
        .set(as(teacher.token, workspaceId))
        .expect(204);
      await http.get('/api/v1/workspace').set(asAssistant).expect(404);
    });

    it('handles declined, revoked and expired invitations', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const invitee = await signUp('email');
      const send = () =>
        http
          .post('/api/v1/workspace/invitations')
          .set(as(teacher.token, workspaceId))
          .send({ email: invitee.email, roleIds: [], extraPermissions: ['students.view'] })
          .expect(201);

      const seats = async (): Promise<unknown> =>
        (await http.get('/api/v1/workspace/members/seats').set(as(teacher.token, workspaceId))).body
          .data;
      expect(await seats()).toEqual({ used: 0, pending: 0, limit: 50 });

      const first = await send();
      // An open invitation holds a place until it is answered (D68).
      expect(await seats()).toEqual({ used: 0, pending: 1, limit: 50 });
      await http
        .post(`/api/v1/me/invitations/${first.body.data.id}/decline`)
        .set(as(invitee.token))
        .expect(204);
      expect(await seats()).toEqual({ used: 0, pending: 0, limit: 50 });
      await http
        .post(`/api/v1/me/invitations/${first.body.data.id}/accept`)
        .set(as(invitee.token))
        .expect(404);

      const second = await send();
      await http
        .delete(`/api/v1/workspace/invitations/${second.body.data.id}`)
        .set(as(teacher.token, workspaceId))
        .expect(204);
      expect((await http.get('/api/v1/me/invitations').set(as(invitee.token))).body.data).toEqual(
        [],
      );

      const third = await send();
      await owner.pool.query(
        `update workspace_invitations set expires_at = now() - interval '1 minute' where id = $1`,
        [third.body.data.id],
      );
      const expired = await http
        .post(`/api/v1/me/invitations/${third.body.data.id}/accept`)
        .set(as(invitee.token))
        .expect(410);
      expect(expired.body.code).toBe('INVITATION_EXPIRED');

      // Another account cannot answer an invitation addressed to someone else.
      const fourth = await send();
      const other = await signUp('email');
      await http
        .post(`/api/v1/me/invitations/${fourth.body.data.id}/accept`)
        .set(as(other.token))
        .expect(404);
    });
  });

  describe('supervision', () => {
    it("shows assistants' activity to the supervisor, without the owner's", async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const supervisorRole = await roleId(teacher.token, workspaceId, 'SUPERVISOR');
      const supervisor = await addAssistant(teacher.token, workspaceId, [supervisorRole]);
      const worker = await addAssistant(
        teacher.token,
        workspaceId,
        [],
        ['members.view', 'members.invite', 'students.view'],
      );

      await http
        .post('/api/v1/workspace/invitations')
        .set(as(worker.token, workspaceId))
        .send({ email: `w${next()}@example.com`, roleIds: [], extraPermissions: ['students.view'] })
        .expect(201);

      const activity = await http
        .get('/api/v1/workspace/staff/activity')
        .set(as(supervisor.token, workspaceId))
        .expect(200);
      const actions = activity.body.data as { action: string; memberId: string }[];
      expect(actions).toContainEqual(
        expect.objectContaining({
          action: 'workspace.invitation.create',
          memberId: worker.memberId,
        }),
      );
      // The owner sent invitations too, but those are not listed.
      expect(actions.filter((a) => a.action === 'workspace.invitation.create')).toHaveLength(1);

      const page = await http
        .get('/api/v1/workspace/staff/activity')
        .query({ limit: 1 })
        .set(as(supervisor.token, workspaceId))
        .expect(200);
      expect(page.body.data).toHaveLength(1);
      const rest = await http
        .get('/api/v1/workspace/staff/activity')
        .query({ limit: 100, cursor: page.body.nextCursor })
        .set(as(supervisor.token, workspaceId))
        .expect(200);
      expect(rest.body.data.map((a: { id: string }) => a.id)).not.toContain(page.body.data[0].id);
      expect(rest.body.data).toHaveLength(actions.length - 1);

      const overview = await http
        .get('/api/v1/workspace/staff/overview')
        .set(as(supervisor.token, workspaceId))
        .expect(200);
      expect(overview.body.data).toContainEqual(
        expect.objectContaining({ memberId: worker.memberId, actionsLast7Days: 2 }),
      );

      await http
        .get('/api/v1/workspace/staff/activity')
        .set(as(worker.token, workspaceId))
        .expect(403);
    });
  });

  describe('student devices', () => {
    it('lets permitted staff remove a device of their own students only', async () => {
      const { teacher, workspaceId } = await applyAsTeacher();
      await approve(workspaceId);
      const support = await roleId(teacher.token, workspaceId, 'SUPPORT');
      const assistant = await addAssistant(teacher.token, workspaceId, [support]);
      const student = await signUp('phone');
      const outsider = await signUp('phone');
      await owner.pool.query(
        `insert into workspace_students (workspace_id, student_user_id) values ($1, $2)`,
        [workspaceId, student.userId],
      );

      const devices = await http
        .get(`/api/v1/workspace/students/${student.userId}/devices`)
        .set(as(assistant.token, workspaceId))
        .expect(200);
      expect(devices.body.data).toHaveLength(1);
      const deviceId = devices.body.data[0].id as string;

      // SUPPORT may view devices but not remove them.
      await http
        .delete(`/api/v1/workspace/students/${student.userId}/devices/${deviceId}`)
        .set(as(assistant.token, workspaceId))
        .expect(403);
      const other = await http
        .get(`/api/v1/workspace/students/${outsider.userId}/devices`)
        .set(as(assistant.token, workspaceId))
        .expect(404);
      expect(other.body.code).toBe('STUDENT_NOT_FOUND');

      await http
        .delete(`/api/v1/workspace/students/${student.userId}/devices/${deviceId}`)
        .set(as(teacher.token, workspaceId))
        .expect(204);
      // The removed device is signed out.
      const refresh = await http
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: student.refreshToken })
        .expect(401);
      expect(refresh.body.code).toBe('AUTH_SESSION_REVOKED');
    });
  });

  it('keeps tenant rows invisible across workspaces at the database level', async () => {
    const a = await applyAsTeacher();
    const b = await applyAsTeacher();
    const app_ = connect(inject('appDatabaseUrl'), 1);
    const client = await app_.pool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.workspace_id', $1, true)`, [a.workspaceId]);
      const roles = await client.query<{ workspace_id: string }>(
        'select workspace_id from workspace_roles',
      );
      expect(roles.rows.length).toBeGreaterThan(0);
      expect(roles.rows.every((r) => r.workspace_id === a.workspaceId)).toBe(true);
      const members = await client.query(
        'select 1 from workspace_members where workspace_id = $1',
        [b.workspaceId],
      );
      expect(members.rowCount).toBe(0);
      await client.query('rollback');
    } finally {
      client.release();
      await app_.pool.end();
    }
  });
});
