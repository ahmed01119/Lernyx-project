import { Pool } from 'pg';
import { createDatabase, type Database } from '../../src/database/database.service.js';

export interface TestDatabase {
  pool: Pool;
  db: Database;
}

export function connect(url: string, maxConnections = 4): TestDatabase {
  const pool = new Pool({ connectionString: url, max: maxConnections });
  return { pool, db: createDatabase(pool) };
}

/** Distinct, valid UUIDs for test workspaces. */
export const WORKSPACE_A = '0190a000-0000-7000-8000-00000000000a';
export const WORKSPACE_B = '0190a000-0000-7000-8000-00000000000b';
