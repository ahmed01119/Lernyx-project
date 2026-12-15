import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { Client } from 'pg';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../../src/database/migrate.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Schema owner (superuser in the container): for test setup only. */
    ownerDatabaseUrl: string;
    /** Restricted runtime role `edu_app`, exactly as the API connects. */
    appDatabaseUrl: string;
    redisUrl: string;
  }
}

const APP_PASSWORD = 'edu_app_test_password';

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [container, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').withDatabase('edu_test').start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  const ownerUrl = container.getConnectionUri();

  await runMigrations(ownerUrl);

  // Production creates the login in the database console; here the test grants it directly.
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  await client.query(`ALTER ROLE edu_app LOGIN PASSWORD '${APP_PASSWORD}'`);
  await client.end();

  const appUrl = new URL(ownerUrl);
  appUrl.username = 'edu_app';
  appUrl.password = APP_PASSWORD;

  project.provide('ownerDatabaseUrl', ownerUrl);
  project.provide('appDatabaseUrl', appUrl.toString());
  project.provide('redisUrl', redis.getConnectionUrl());

  return async () => {
    await Promise.all([container.stop(), redis.stop()]);
  };
}
