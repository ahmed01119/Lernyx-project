import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { DATABASE, databaseUrl, ROOT, SERVER_URL } from './settings.ts';

// An empty database with every migration, for one run. The API and the site must be built.
const server = new Client({ connectionString: SERVER_URL });
await server.connect();
await server.query(`drop database if exists ${DATABASE} with (force)`);
await server.query(`create database ${DATABASE}`);
await server.end();
rmSync(join(ROOT, 'apps/e2e/.data'), { recursive: true, force: true });

const { status } = spawnSync(process.execPath, ['dist/database/migrate.js'], {
  cwd: join(ROOT, 'apps/api'),
  env: { ...process.env, DATABASE_MIGRATION_URL: databaseUrl() },
  stdio: 'inherit',
});
process.exitCode = status ?? 1;
