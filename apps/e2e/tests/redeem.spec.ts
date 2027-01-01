import { expect, signUp, test } from '../support/fixtures.ts';

test('a code from a card opens the course, once', async ({ page, newDevice, teacher, t }) => {
  const code = await teacher.newCode();
  await signUp(page, t);
  await page.goto('/learn/redeem');
  await page.locator('#access-code').fill(code);
  await page.getByRole('button', { name: t('redeem.submit') }).click();
  await expect(page.getByRole('heading', { name: t('redeem.opened') })).toBeVisible();
  await page.getByRole('link', { name: t('redeem.open.COURSE') }).click();
  await expect(page).toHaveURL(new RegExp(teacher.course.page));
  await expect(page.getByText(t('publicPages.youHaveIt')).first()).toBeVisible();

  const other = await newDevice();
  await signUp(other, t);
  await other.goto('/learn/redeem');
  await other.locator('#access-code').fill(code);
  await other.getByRole('button', { name: t('redeem.submit') }).click();
  await expect(other.getByRole('alert')).toBeVisible();
  await expect(other.getByRole('heading', { name: t('redeem.opened') })).toBeHidden();
});
