import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inject } from 'vitest';
import { DatabaseService } from '../../src/database/database.service.js';
import { AuditLogKeeper } from '../../src/modules/admin/application/audit-log-keeper.js';
import { WatchingKeeper } from '../../src/modules/content/application/watching-keeper.js';
import { WorkerModule } from '../../src/worker/worker.module.js';
import { connect, type TestDatabase, WORKSPACE_A, WORKSPACE_B } from './database-helpers.js';

/** Watching history after 12 months, the activity log after 3 years (M11.6, D125, SEC2). */
describe('deleting by age', () => {
  let worker: INestApplication;
  let owner: TestDatabase;
  const ANYBODY = '0190a000-0000-7000-8000-0000000000aa';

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
    // Not started, so no job runs by itself.
    worker = (
      await Test.createTestingModule({ imports: [WorkerModule] }).compile()
    ).createNestApplication();
    owner = connect(inject('ownerDatabaseUrl'), 1);
  });

  afterAll(async () => {
    await owner.pool.query('delete from watch_sessions where user_id = $1', [ANYBODY]);
    await worker.close();
    await owner.pool.end();
  });

  /** Sessions of nobody in particular: what they point to does not matter here. */
  async function watched(workspace: string, ages: string[]) {
    await owner.pool.query('set session_replication_role = replica');
    for (const age of ages) {
      await owner.pool.query(
        `insert into watch_sessions (workspace_id, user_id, media_asset_id, ip, started_at)
         values ($1, $2, $2, '10.0.0.1', now() - $3::interval)`,
        [workspace, ANYBODY, age],
      );
    }
    await owner.pool.query('set session_replication_role = default');
  }
  const left = async () =>
    (
      await owner.pool.query<{ days: number }>(
        `select extract(day from now() - started_at)::int as days from watch_sessions
         where user_id = $1 order by 1`,
        [ANYBODY],
      )
    ).rows.map((r) => r.days);

  it('deletes watch sessions of every workspace after 12 months, and no others', async () => {
    await watched(WORKSPACE_A, ['1 day', '360 days', '370 days', '500 days']);
    await watched(WORKSPACE_B, ['2 days', '400 days', '900 days']);
    // Smaller parts than what is due, so it takes several.
    expect(await worker.get(WatchingKeeper, { strict: false }).run(3)).toBe(4);
    expect(await left()).toEqual([1, 2, 360]);
    expect(await worker.get(WatchingKeeper, { strict: false }).run()).toBe(0);
  });

  it('lets nothing in the app delete newer watching, nor old watching as a workspace', async () => {
    await watched(WORKSPACE_A, ['700 days']);
    const before = await left();
    const database = worker.get(DatabaseService, { strict: false });
    const all = `delete from watch_sessions where user_id = '${ANYBODY}'`;
    await database.transaction((tx) => tx.execute(all), { workspaceId: WORKSPACE_A });
    expect(await left()).toEqual(before);
    await database.transaction((tx) => tx.execute(all), { platformAdmin: true });
    expect(await left()).toEqual(before.filter((days) => days < 365));
  });

  it('drops whole months of the activity log over 3 years old', async () => {
    const months = async () =>
      (
        await owner.pool.query<{ name: string }>(
          `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
           where i.inhparent = 'audit_logs'::regclass order by 1`,
        )
      ).rows.map((r) => r.name);
    const existing = await months();
    // 37 months back is over 3 years old to its last day; 36 months back is not yet.
    const made: string[] = [];
    for (const back of [50, 37, 36]) {
      const { rows } = await owner.pool.query<{ name: string; start: string; end: string }>(
        `select 'audit_logs_' || to_char(m, 'YYYY_MM') as name, m::text as start,
           (m + interval '1 month')::text as end
         from (select date_trunc('month', now() at time zone 'UTC')
           - make_interval(months => $1) as m) x`,
        [back],
      );
      const [{ name, start, end }] = rows;
      await owner.pool.query(
        `create table ${name} partition of audit_logs for values from ('${start}Z') to ('${end}Z')`,
      );
      await owner.pool.query(
        `insert into audit_logs (occurred_at, actor_type, action, entity_type)
         values ('${start}Z', 'SYSTEM', 'test.old', 'test')`,
      );
      made.push(name);
    }

    expect(await worker.get(AuditLogKeeper, { strict: false }).run()).toBe(2);
    expect(await months()).toEqual([made[2], ...existing]);
    const { rows } = await owner.pool.query(`select 1 from audit_logs where action = 'test.old'`);
    expect(rows).toHaveLength(1);
    expect(await worker.get(AuditLogKeeper, { strict: false }).run()).toBe(0);
    await owner.pool.query(`drop table ${made[2]}`);
  });

  it('still lets the app change nothing in the activity log', async () => {
    const database = worker.get(DatabaseService, { strict: false });
    for (const change of ['delete from audit_logs', `update audit_logs set action = 'x'`]) {
      await expect(
        database.transaction((tx) => tx.execute(change), { platformAdmin: true }),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    }
  });
});
