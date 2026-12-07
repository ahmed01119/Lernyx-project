import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { loadLocalEnvFile } from '../config/env.js';

/** Tables partitioned by month, kept 12 months ahead on every deploy. */
const MONTHLY_PARTITIONED_TABLES = ['audit_logs'] as const;
const PARTITION_MONTHS_AHEAD = 12;

// `drizzle/` sits next to `src/` and `dist/`, so the same path works from source and from the build.
const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle');

/**
 * Applies pending migrations, then makes sure future partitions exist.
 * Runs as the schema owner (`DATABASE_MIGRATION_URL`), never as the restricted app role.
 */
export async function runMigrations(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const db = drizzle({ client: pool });
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    for (const table of MONTHLY_PARTITIONED_TABLES) {
      await db.execute(
        sql`select ensure_monthly_partitions(${table}::regclass, ${PARTITION_MONTHS_AHEAD})`,
      );
    }
  } finally {
    await pool.end();
  }
}

// CLI entry point: `pnpm db:migrate`.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadLocalEnvFile();
  const url = process.env['DATABASE_MIGRATION_URL'];
  if (!url) {
    console.error('DATABASE_MIGRATION_URL is not set.');
    process.exit(1);
  }
  await runMigrations(url);
  console.log('Migrations applied.');
}
