import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // HTTP-level tests touch neither the database nor Redis; both connect lazily, so any valid URL works.
    env: {
      DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
      REDIS_URL: 'redis://127.0.0.1:1',
      JWT_SECRET: 'e2e-test-jwt-secret-0123456789abcdef',
      OTP_PEPPER: 'e2e-test-otp-pepper-0123456789abcdef',
      DATA_ENCRYPTION_KEY: 'e2e-test-data-key-0123456789abcdef',
    },
  },
});
