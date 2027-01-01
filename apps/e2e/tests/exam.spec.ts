import { expect, signUp, test } from '../support/fixtures.ts';
import { QUESTIONS } from '../support/people.ts';

test('a student takes an exam, and its marks come back', async ({ page, teacher, t }) => {
  const { email } = await signUp(page, t);
  await teacher.give(email);
  await page.goto(teacher.examPage);
  await page.getByRole('button', { name: t('exams.take.start') }).click();
  await page.getByText(QUESTIONS[0].options![0].body).click();
  await page.getByText(t('exams.false'), { exact: true }).click();
  await expect(page.getByText(t('exams.take.sync.saved')).first()).toBeVisible();

  // Nothing is lost when the page closes half way.
  await page.reload();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(2);

  await page.getByRole('button', { name: t('exams.take.submit') }).click();
  await page.getByRole('button', { name: t('exams.take.submitNow') }).click();
  await expect(page).toHaveURL(new RegExp(`${teacher.examPage}/r/`));
  // The first answer is right (2) and the second wrong (0 of 1).
  await expect(page.locator('main')).toContainText(/2\s*(\/|من|of|out of)\s*3/);
});
