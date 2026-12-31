import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { requestContext } from '../common/request-context/request-context.js';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Who a transaction runs for. Defaults to the current request context. */
export interface TenantScope {
  workspaceId?: string;
  userId?: string;
  /** Verified email; set only to read the invitations sent to it. */
  userEmail?: string;
  /** Verified phone; set only to claim the center records made for it (M5.5a). */
  userPhone?: string;
  /** HMAC of a typed access code; set only to find that one code across workspaces (M2.2b). */
  accessCodeHash?: string;
  /** Super Admin: row-level security lets every workspace through (only after AdminGuard). */
  platformAdmin?: boolean;
}

export function createDatabase(pool: Pool): Database {
  return drizzle({ client: pool, schema, casing: 'snake_case' });
}

/**
 * Runs `fn` in one transaction with the tenant scope set for row-level security (D36).
 * `set_config(..., true)` is `SET LOCAL`: the values vanish at commit/rollback, so a pooled
 * connection (PgBouncer transaction mode) never carries one workspace's scope into another request.
 * Without a workspace, tenant tables return no rows and reject writes (fail closed).
 */
export async function runScoped<T>(
  db: Database,
  scope: TenantScope,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.workspace_id', ${scope.workspaceId ?? ''}, true),
                 set_config('app.user_id', ${scope.userId ?? ''}, true),
                 set_config('app.user_email', ${scope.userEmail ?? ''}, true),
                 set_config('app.user_phone', ${scope.userPhone ?? ''}, true),
                 set_config('app.access_code_hash', ${scope.accessCodeHash ?? ''}, true),
                 set_config('app.platform_admin', ${scope.platformAdmin ? 'on' : ''}, true)`,
    );
    return fn(tx);
  });
}

/**
 * Row-level security is what keeps one workspace out of another, and a superuser or a role with
 * BYPASSRLS is not subject to it: with one of those in DATABASE_URL everything would work, unprotected.
 * So each new connection is asked, and one like that is never used (D126).
 */
export function refuseUnprotected(client: PoolClient, done: (error?: Error) => void): void {
  client
    .query<{ free: boolean }>(
      'select rolsuper or rolbypassrls as free from pg_roles where rolname = current_user',
    )
    .then(({ rows }) => {
      if (rows[0]?.free === false) done();
      else done(new Error('DATABASE_URL must use a role that row-level security applies to (D62)'));
    }, done);
}

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly pool: Pool;
  /** Unscoped access: only for tables without row-level security. Tenant data goes through `transaction`. */
  readonly db: Database;

  constructor(@Inject(ENV) env: Env) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      verify: refuseUnprotected,
    });
    this.db = createDatabase(this.pool);
  }

  /** Transaction scoped to `scope`, or to the current request's user and workspace. */
  transaction<T>(fn: (tx: Tx) => Promise<T>, scope?: TenantScope): Promise<T> {
    const context = requestContext.get();
    return runScoped(
      this.db,
      scope ?? {
        workspaceId: context?.workspaceId,
        userId: context?.userId,
        platformAdmin: context?.platformAdmin,
      },
      fn,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/** Moves an open transaction into a workspace's scope, e.g. right after creating the workspace. */
export async function setWorkspaceScope(tx: Tx, workspaceId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
}

/**
 * Moves an open transaction into another person's scope, to write what belongs to them (e.g. a
 * notification about what the signed-in user just did to a link they share).
 */
export async function setUserScope(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
}
