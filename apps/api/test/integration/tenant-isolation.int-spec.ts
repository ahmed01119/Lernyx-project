import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { inject } from 'vitest';
import { refuseUnprotected, runScoped } from '../../src/database/database.service.js';
import { auditLogs } from '../../src/modules/admin/infrastructure/audit-log.schema.js';
import { AuditLogWriter } from '../../src/modules/admin/infrastructure/audit-log.writer.js';
import { requestContext } from '../../src/common/request-context/request-context.js';
import { connect, WORKSPACE_A, WORKSPACE_B, type TestDatabase } from './database-helpers.js';

// Proves the multi-tenancy guarantees of D36 at the database level, as the API's own role.

/** PostgreSQL error code of a failed query (Drizzle wraps the driver error in `cause`). */
async function pgErrorCode(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  throw new Error('Expected the query to fail');
}

const INSUFFICIENT_PRIVILEGE = '42501';

describe('tenant isolation (row-level security)', () => {
  let owner: TestDatabase;
  let app: TestDatabase;
  const audit = new AuditLogWriter();

  beforeAll(() => {
    owner = connect(inject('ownerDatabaseUrl'));
    app = connect(inject('appDatabaseUrl'));
  });

  afterAll(async () => {
    await Promise.all([owner.pool.end(), app.pool.end()]);
  });

  beforeEach(async () => {
    await owner.db.execute(sql`truncate audit_logs`);
  });

  const recordIn = (workspaceId: string | undefined, action = 'test.action') =>
    runScoped(app.db, { workspaceId }, (tx) => audit.record(tx, { action, entityType: 'test' }));

  const readAs = (workspaceId: string | undefined) =>
    runScoped(app.db, { workspaceId }, (tx) => tx.select().from(auditLogs));

  it('a workspace reads its own rows', async () => {
    await recordIn(WORKSPACE_A);
    const rows = await readAs(WORKSPACE_A);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: WORKSPACE_A, actorType: 'SYSTEM' });
  });

  it('another workspace cannot see them', async () => {
    await recordIn(WORKSPACE_A);
    expect(await readAs(WORKSPACE_B)).toHaveLength(0);
  });

  it('an unscoped transaction sees no tenant rows (fails closed)', async () => {
    await recordIn(WORKSPACE_A);
    expect(await readAs(undefined)).toHaveLength(0);
  });

  it('cannot write a row into another workspace', async () => {
    const code = await pgErrorCode(() =>
      runScoped(app.db, { workspaceId: WORKSPACE_A }, (tx) =>
        tx.insert(auditLogs).values({
          workspaceId: WORKSPACE_B,
          actorType: 'SYSTEM',
          action: 'test.forged',
          entityType: 'test',
        }),
      ),
    );
    expect(code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('audit rows are append-only for the app role', async () => {
    await recordIn(WORKSPACE_A);
    const scoped = (query: ReturnType<typeof sql>) =>
      runScoped(app.db, { workspaceId: WORKSPACE_A }, (tx) => tx.execute(query));
    expect(await pgErrorCode(() => scoped(sql`update audit_logs set action = 'x'`))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(await pgErrorCode(() => scoped(sql`delete from audit_logs`))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('partitions cannot be queried directly to get around the policies', async () => {
    const partition = await owner.db.execute<{ name: string }>(
      sql`select inhrelid::regclass::text as name from pg_inherits
          where inhparent = 'audit_logs'::regclass limit 1`,
    );
    const name = partition.rows[0].name;
    expect(await pgErrorCode(() => app.db.execute(sql.raw(`select * from ${name}`)))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('the scope ends with the transaction, so a pooled connection does not leak it', async () => {
    // One connection: the second transaction reuses exactly the connection the first one scoped.
    const single = connect(inject('appDatabaseUrl'), 1);
    try {
      await runScoped(single.db, { workspaceId: WORKSPACE_A }, (tx) =>
        audit.record(tx, { action: 'test.action', entityType: 'test' }),
      );
      const rows = await runScoped(single.db, {}, (tx) => tx.select().from(auditLogs));
      expect(rows).toHaveLength(0);
    } finally {
      await single.pool.end();
    }
  });

  it('an audit row rolls back together with the change it records', async () => {
    await expect(
      runScoped(app.db, { workspaceId: WORKSPACE_A }, async (tx) => {
        await audit.record(tx, { action: 'test.action', entityType: 'test' });
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    expect(await readAs(WORKSPACE_A)).toHaveLength(0);
  });

  it('captures the request context (actor, request id, ip)', async () => {
    const userId = '0190a000-0000-7000-8000-0000000000c1';
    await requestContext.run(
      { requestId: 'req-12345678', userId, ip: '197.0.0.1', userAgent: 'vitest' },
      () =>
        runScoped(app.db, { workspaceId: WORKSPACE_A, userId }, (tx) =>
          audit.record(tx, {
            action: 'attendance.update',
            entityType: 'attendance_record',
            before: { status: 'ABSENT' },
            after: { status: 'PRESENT' },
          }),
        ),
    );
    const [row] = await readAs(WORKSPACE_A);
    expect(row).toMatchObject({
      actorType: 'USER',
      actorUserId: userId,
      requestId: 'req-12345678',
      ip: '197.0.0.1',
      before: { status: 'ABSENT' },
      after: { status: 'PRESENT' },
    });
  });

  it('never works through a database user the protection does not apply to', async () => {
    const ask = async (url: string) => {
      const pool = new Pool({ connectionString: url, max: 1, verify: refuseUnprotected });
      try {
        return (await pool.query<{ one: number }>('select 1 as one')).rows[0].one;
      } finally {
        await pool.end();
      }
    };
    expect(await ask(inject('appDatabaseUrl'))).toBe(1);
    await expect(ask(inject('ownerDatabaseUrl'))).rejects.toThrow(/row-level security/);
  });
});
