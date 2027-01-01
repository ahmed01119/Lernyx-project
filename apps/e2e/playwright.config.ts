import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import type { Options } from './support/fixtures.ts';
import { API_ENV, PORTS, ROOT, SITE } from './support/settings.ts';

const ci = !!process.env['CI'];

/** `pnpm e2e` from the root, after `pnpm build` and `docker compose up -d`. */
export default defineConfig<Options>({
  testDir: 'tests',
  outputDir: '.data/results',
  fullyParallel: true,
  workers: 2,
  forbidOnly: ci,
  // A test that passes only the second time is reported as flaky.
  retries: ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: '.data/report' }]]
    : 'list',
  use: {
    baseURL: SITE,
    // The installed browser: Playwright's own cannot play the videos phones record (H.264).
    channel: process.env['E2E_BROWSER'] ?? 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    { name: 'ar', use: { lang: 'ar', locale: 'ar-EG', timezoneId: 'Africa/Cairo' } },
    { name: 'en', use: { lang: 'en', locale: 'en-GB', timezoneId: 'Africa/Cairo' } },
  ],
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: join(ROOT, 'apps/api'),
      env: API_ENV,
      url: `http://127.0.0.1:${PORTS.api}/api/v1/health/ready`,
      // Something else answering there would be tested in its place.
      reuseExistingServer: false,
    },
    {
      command: 'node dist/web/server/server.mjs',
      cwd: join(ROOT, 'apps/web'),
      env: {
        PORT: String(PORTS.web),
        API_INTERNAL_URL: `http://127.0.0.1:${PORTS.api}`,
        NG_ALLOWED_HOSTS: 'localhost',
      },
      url: `http://127.0.0.1:${PORTS.web}/healthz`,
      reuseExistingServer: false,
    },
    {
      command: 'node support/proxy.ts',
      url: `${SITE}/healthz`,
      reuseExistingServer: false,
    },
  ],
});
