import { enterCode, expect, signUp, test } from '../support/fixtures.ts';
import { codeFor, newEmail, PASSWORD } from '../support/people.ts';

test('a student signs up with a code, and stays signed in', async ({ page, t, lang }) => {
  await signUp(page, t);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  await page.reload();
  await page.goto('/auth/login');
  await expect(page).not.toHaveURL(/\/auth\//);
});

test('a wrong code opens nothing', async ({ page, t }) => {
  const email = newEmail('student');
  await page.goto('/auth/register');
  await page.locator('#fullName').fill('يوسف سامح');
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#terms').check();
  await page.getByRole('button', { name: t('auth.register.submit') }).click();
  const code = await codeFor(email);
  await enterCode(page, t, code === '123456' ? '654321' : '123456');
  await expect(page.getByText(t('errors.AUTH_OTP_INVALID'))).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/verify/);
});
