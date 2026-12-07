import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // HTTP-level tests do not touch the database; the pool connects lazily, so any valid URL works.
    env: { DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused' },
  },
});
