import { enterCode, expect, signIn, signUp, test } from '../support/fixtures.ts';
import { addDevices, codeFor } from '../support/people.ts';

test('a student adds a device with a code, up to four', async ({ page, newDevice, t }) => {
  const { email, code } = await signUp(page, t);

  const second = await newDevice();
  await signIn(second, t, email);
  await expect(second.getByText(t('auth.verify.newDevice'))).toBeVisible();
  await enterCode(second, t, await codeFor(email, code));
  await expect(second).not.toHaveURL(/\/auth\//);

  // A new code comes once a minute, so two more are written down directly.
  await addDevices(email, 2);
  const fifth = await newDevice();
  await signIn(fifth, t, email);
  await expect(fifth.getByText(t('errors.AUTH_DEVICE_LIMIT_REACHED'))).toBeVisible();

  // The first one is not thrown out by the others.
  await page.goto('/account');
  await expect(page).not.toHaveURL(/\/auth\//);
});
