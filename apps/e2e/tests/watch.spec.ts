import { expect, signUp, test } from '../support/fixtures.ts';

test('a student watches a lesson, and what played is counted', async ({ page, teacher, t }) => {
  const { email } = await signUp(page, t);
  // Not theirs yet.
  await page.goto(teacher.lessonPage);
  await expect(page.locator('video')).toHaveCount(0);

  await teacher.give(email);
  await page.goto(teacher.lessonPage);
  await page.getByRole('button', { name: t('learn.play') }).click();
  const video = page.locator('video');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
    .toBeGreaterThan(3);
  const report = page.waitForResponse(
    (answer) => answer.request().method() === 'POST' && answer.url().includes('/heartbeat'),
  );
  await video.click();
  const { data } = (await (await report).json()) as { data: { videoPercent: number } };
  expect(data.videoPercent).toBeGreaterThan(0);
  expect(data.videoPercent).toBeLessThan(90);
});
