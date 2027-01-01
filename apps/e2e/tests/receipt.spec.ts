import { join } from 'node:path';
import { enterCode, expect, signIn, signUp, test } from '../support/fixtures.ts';
import { codeFor } from '../support/people.ts';

test('a teacher approves a receipt, and the course opens', async ({
  page,
  newDevice,
  teacher,
  t,
}) => {
  await signUp(page, t);
  await page.goto(teacher.payPage);
  await page
    .locator('#receipt-picture')
    .setInputFiles(join(import.meta.dirname, '../fixtures/receipt.jpg'));
  const reference = String(Date.now());
  await page.locator('#receipt-reference').fill(reference);
  await page.locator('#receipt-sender').fill('01012345678');
  await page.getByRole('button', { name: t('payments.submit') }).click();
  await expect(page.getByText(t('payments.state.PENDING')).first()).toBeVisible();

  const desk = await newDevice();
  await signIn(desk, t, teacher.email);
  await enterCode(desk, t, teacher.usedCode(await codeFor(teacher.email, teacher.usedCode())));
  await expect(desk).toHaveURL(new RegExp(`/w/${teacher.slug}`));
  await desk.goto(`/w/${teacher.slug}/receipts`);
  await desk.getByRole('link', { name: 'مريم سامح' }).first().click();
  await expect(desk.getByText(reference)).toBeVisible();
  // The picture came whole, and not only its frame.
  const picture = desk.getByAltText(t('payments.picture'));
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await desk.getByRole('button', { name: t('receipts.approve') }).click();
  await expect(desk.getByText(t('payments.state.APPROVED')).first()).toBeVisible();

  await page.goto(teacher.course.page);
  await expect(page.getByText(t('publicPages.youHaveIt')).first()).toBeVisible();
});
