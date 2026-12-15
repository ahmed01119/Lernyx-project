import { sql } from 'drizzle-orm';
import { inject } from 'vitest';
import { connect, type TestDatabase } from './database-helpers.js';

// Guards that keep later milestones honest: they fail as soon as a new table breaks a convention.

describe('schema conventions', () => {
  let owner: TestDatabase;

  beforeAll(() => {
    owner = connect(inject('ownerDatabaseUrl'));
  });

  afterAll(async () => {
    await owner.pool.end();
  });

  it('every table with a workspace_id column has row-level security enabled and forced', async () => {
    const { rows } = await owner.db.execute<{
      table: string;
      enabled: boolean;
      forced: boolean;
    }>(sql`
      select c.relname as table, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
    `);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r.enabled || !r.forced).map((r) => r.table)).toEqual([]);
  });

  it('every row-level secured table has a Super Admin policy', async () => {
    const { rows } = await owner.db.execute<{ table: string }>(sql`
      select c.relname as table
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
        and c.relrowsecurity
        and not exists (
          select 1 from pg_policies p
          where p.schemaname = 'public' and p.tablename = c.relname
            and p.qual like '%app_is_platform_admin()%'
        )
    `);
    expect(rows.map((r) => r.table)).toEqual([]);
  });

  it('the app role cannot bypass row-level security and owns nothing', async () => {
    const { rows } = await owner.db.execute<{ super: boolean; bypass: boolean; owned: number }>(sql`
      select r.rolsuper as super, r.rolbypassrls as bypass,
             (select count(*)::int from pg_class c where c.relowner = r.oid) as owned
      from pg_roles r where r.rolname = 'edu_app'
    `);
    expect(rows[0]).toEqual({ super: false, bypass: false, owned: 0 });
  });

  it('generates time-ordered UUIDv7 ids', async () => {
    const { rows } = await owner.db.execute<{ version: number }>(
      sql`select uuid_extract_version(uuidv7()) as version`,
    );
    expect(Number(rows[0].version)).toBe(7);
  });

  it('keeps 12 months of future audit_logs partitions', async () => {
    const { rows } = await owner.db.execute<{ count: number }>(sql`
      select count(*)::int as count from pg_inherits where inhparent = 'audit_logs'::regclass
    `);
    expect(rows[0].count).toBe(13);
  });

  it('set_updated_at() refreshes updated_at on update', async () => {
    // Temp tables live on one connection, so use a single client for the whole check.
    const client = await owner.pool.connect();
    try {
      await client.query(`
        create temp table t (id int primary key, updated_at timestamptz not null default '2000-01-01');
        create trigger t_set_updated_at before update on t for each row execute function set_updated_at();
        insert into t (id) values (1);
        update t set id = 1;
      `);
      const { rows } = await client.query<{ updated_at: Date }>('select updated_at from t');
      expect(rows[0].updated_at.getFullYear()).toBeGreaterThan(2000);
    } finally {
      client.release();
    }
  });
});
