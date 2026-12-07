import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

// Every environment variable the API reads, validated once at startup (section 7.1: "Config").
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  // Runtime connection: the restricted `edu_app` role, which is subject to row-level security.
  DATABASE_URL: z.url(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/**
 * Loads the repository's local `.env` into `process.env` during development.
 * Searches upward from the working directory, so it works from the repo root and from `apps/api`.
 * Production gets its variables from the platform, never from a file.
 */
export function loadLocalEnvFile(startDir: string = process.cwd()): void {
  if (process.env['NODE_ENV'] === 'production') return;
  let dir = startDir;
  for (let depth = 0; depth < 4; depth++) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}
