import { join } from 'node:path';

/** Where things are while the browser tests run. Ports of their own, apart from development's. */
export const PORTS = { site: 4300, web: 4301, api: 4302 };
/** The load tests name a server of their own (load/seed.ts). */
export const SITE = process.env['LOAD_SITE'] ?? `http://localhost:${PORTS.site}`;
export const ROOT = join(import.meta.dirname, '../../..');

const env = process.env;
/** The owner of the database server: `docker compose up -d` starts one that answers here. */
export const SERVER_URL =
  env['E2E_DATABASE_SERVER'] ?? 'postgres://edu:edu_local_password@localhost:5434/edu';
/** Made anew by every run, and never the one of development. */
export const DATABASE = 'edu_e2e';

export function databaseUrl(user?: string, password?: string): string {
  if (env['LOAD_DATABASE_URL']) return env['LOAD_DATABASE_URL'];
  const url = new URL(SERVER_URL);
  url.pathname = `/${DATABASE}`;
  if (user) {
    url.username = user;
    url.password = password ?? '';
  }
  return url.href;
}

export const API_ENV = {
  // Over http on one machine, with codes written to a file in place of sent (dev-otp-codes.txt).
  NODE_ENV: 'development',
  APP_ENV: 'local',
  PORT: String(PORTS.api),
  APP_URL: SITE,
  DATABASE_URL: databaseUrl('edu_app', env['E2E_APP_PASSWORD'] ?? 'edu_app_local_password'),
  // A Redis database of its own, so the limits of a past run are not ours.
  REDIS_URL: env['E2E_REDIS_URL'] ?? 'redis://localhost:6379/9',
  JWT_SECRET: 'browser-tests-jwt-secret-0123456789abc',
  OTP_PEPPER: 'browser-tests-otp-pepper-0123456789abc',
  DATA_ENCRYPTION_KEY: 'browser-tests-data-key-0123456789abcd',
  COOKIE_SECURE: 'false',
  // Each test comes from an address of its own (fixtures.ts), as people do.
  TRUST_PROXY: '1',
  MEDIA_STORAGE_DIR: join(ROOT, 'apps/e2e/.data/media'),
};
