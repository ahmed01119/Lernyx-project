import { defineConfig } from 'vitest/config';

// Integration tests against a real PostgreSQL started by Testcontainers (requires Docker).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.int-spec.ts'],
    globalSetup: ['./test/integration/global-setup.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
