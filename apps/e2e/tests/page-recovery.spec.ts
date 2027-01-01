import { expect, test } from '../support/fixtures.ts';

// A page's own code, which the browser asks for when the page opens.
const CODE = /\/chunk-[^/]+\.js$/;

test('a page whose code did not arrive opens by itself', async ({ page, t }) => {
  await page.goto('/auth/login');
  await page.waitForLoadState('networkidle');
  let lost = 0;
  await page.route(CODE, (route) => (lost++ === 0 ? route.abort() : route.continue()));
  await page.locator('a[href^="/auth/register"]').first().click();
  await expect(page.getByRole('button', { name: t('auth.register.submit') })).toBeVisible();
  expect(lost).toBeGreaterThan(0);
});

test('without a connection the site says so, and goes on when asked', async ({ page, t }) => {
  await page.goto('/auth/login');
  await page.waitForLoadState('networkidle');
  await page.route(CODE, (route) => route.abort());
  await page.route('**/healthz', (route) => route.abort());
  await page.locator('a[href^="/auth/register"]').first().click();
  await expect(page.getByText(t('common.pageStuck'))).toBeVisible();

  await page.unrouteAll();
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(page.getByRole('button', { name: t('auth.register.submit') })).toBeVisible();
});

test('a file of an older version is not answered with a page', async ({ request }) => {
  const answer = await request.get('/chunk-GONE1234.js');
  expect(answer.status()).toBe(404);
  expect(answer.headers()['cache-control']).toBe('no-store');
});
