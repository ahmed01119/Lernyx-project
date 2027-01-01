import { readFile } from 'node:fs/promises';
import { PASSWORD } from '../support/people.ts';
import { expect, signUp, test } from '../support/fixtures.ts';

test('a student downloads their own data, once a day', async ({ page, t }) => {
  const student = await signUp(page, t);
  await page.goto('/learn/account');
  const ask = async () => {
    await page.getByRole('button', { name: t('account.data.start') }).click();
    await page.locator('#data-password').fill(PASSWORD);
  };
  await ask();
  const arrives = page.waitForEvent('download');
  await page.getByRole('button', { name: t('account.data.submit') }).click();
  const file = await arrives;
  expect(file.suggestedFilename()).toMatch(/^lernova-data-.*\.html$/);
  expect(await readFile(await file.path(), 'utf8')).toContain(student.email);
  await expect(page.getByText(t('account.data.ready'))).toBeVisible();

  await page.reload();
  await ask();
  await page.getByRole('button', { name: t('account.data.submit') }).click();
  await expect(page.getByText(t('errors.ACCOUNT_DATA_ONCE_A_DAY'))).toBeVisible();
});
