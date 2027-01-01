import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  test as base,
} from '@playwright/test';
import { codeFor, newAddress, newEmail, newTeacher, PASSWORD, type Teacher } from './people.ts';
import { type Lang, textsOf } from './texts.ts';

export interface Options {
  lang: Lang;
}

interface Tools {
  /** The site's words in this run's language. */
  t: ReturnType<typeof textsOf>;
  /** Another person, or the same one on another device: a browser of their own. */
  newDevice: () => Promise<Page>;
}

interface Shared {
  teacher: Teacher;
}

/** Nothing in these flows should break a page or meet its security policy. */
const problems: string[] = [];

async function openDevice(browser: Browser, lang: Lang, options: object): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...options,
    extraHTTPHeaders: { 'X-Forwarded-For': newAddress() },
  });
  await context.addInitScript((value) => {
    // An empty page, before the first address, has no storage.
    if (location.protocol.startsWith('http')) localStorage.setItem('lx.lang', value);
  }, lang);
  await context.exposeFunction('reportBlocked', (what: string) => problems.push(what));
  await context.addInitScript(() =>
    addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { reportBlocked: (what: string) => void }).reportBlocked;
      report(`blocked by the page policy: ${event.effectiveDirective} ${event.blockedURI}`);
    }),
  );
  context.on('weberror', (error) => problems.push(error.error().message));
  return context;
}

export const test = base.extend<Options & Tools, Shared>({
  lang: ['ar', { option: true }],
  t: async ({ lang }, use) => use(textsOf(lang)),
  newDevice: async (
    { browser, lang, contextOptions, locale, timezoneId, viewport, baseURL },
    use,
  ) => {
    const open: BrowserContext[] = [];
    problems.length = 0;
    await use(async () => {
      const context = await openDevice(browser, lang, {
        ...contextOptions,
        locale,
        timezoneId,
        viewport,
        baseURL,
      });
      open.push(context);
      return context.newPage();
    });
    for (const context of open) await context.close();
    expect(problems).toEqual([]);
  },
  page: async ({ newDevice }, use) => use(await newDevice()),
  // eslint-disable-next-line no-empty-pattern -- Playwright reads what a fixture needs from here.
  teacher: [async ({}, use) => use(await newTeacher()), { scope: 'worker' }],
});
export { expect };

/** Signs up on the page, as a student does. Returns the email and the code that was used. */
export async function signUp(
  page: Page,
  t: Tools['t'],
  next = '',
): Promise<{ email: string; code: string }> {
  const email = newEmail('student');
  await page.goto(`/auth/register${next && `?next=${encodeURIComponent(next)}`}`);
  await page.locator('#fullName').fill('مريم سامح');
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#terms').check();
  await page.getByRole('button', { name: t('auth.register.submit') }).click();
  await expect(page.getByRole('heading', { name: t('auth.verify.title') })).toBeVisible();
  const code = await codeFor(email);
  await enterCode(page, t, code);
  await expect(page).not.toHaveURL(/\/auth\//);
  return { email, code };
}

export async function signIn(page: Page, t: Tools['t'], email: string): Promise<void> {
  await page.goto('/auth/login');
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: t('auth.login.submit'), exact: true }).click();
}

export async function enterCode(page: Page, t: Tools['t'], code: string): Promise<void> {
  await page.locator('#code').fill(code);
  // The page may send a full code by itself.
  await page
    .getByRole('button', { name: t('auth.verify.submit') })
    .click({ timeout: 2000 })
    .catch(() => undefined);
}
