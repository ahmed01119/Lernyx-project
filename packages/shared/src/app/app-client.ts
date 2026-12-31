import type { NotificationKind } from '../notifications/notification.schemas.js';

// The phone app (M11, D124): how it names itself to the API, and what the API leaves out for it.

export const APP_PLATFORMS = ['ANDROID', 'IOS'] as const;
export type AppPlatform = (typeof APP_PLATFORMS)[number];

/** Sent with every call from the app, e.g. `x-app-platform: ANDROID`, `x-app-version: 1.0.0`. */
export const APP_PLATFORM_HEADER = 'x-app-platform';
export const APP_VERSION_HEADER = 'x-app-version';

/** Where the app's own pages live inside the phone: Android, then iPhone. */
export const APP_ORIGINS = ['https://localhost', 'capacitor://localhost'] as const;

const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

/** True for `major.minor.patch`. */
export const isAppVersion = (version: string): boolean => VERSION.test(version);

/** True when `version` is `minimum` or newer. Anything that is not a version is older. */
export function meetsAppVersion(version: string, minimum: string): boolean {
  const have = VERSION.exec(version)?.slice(1).map(Number);
  const need = VERSION.exec(minimum)?.slice(1).map(Number);
  if (!need) return true;
  if (!have) return false;
  for (let i = 0; i < 3; i++) {
    if (have[i] !== need[i]) return (have[i] ?? 0) > (need[i] ?? 0);
  }
  return true;
}

/** Notifications about paying, which the app neither shows nor counts (D124 rule 3). */
export const SELLING_NOTIFICATIONS: readonly NotificationKind[] = [
  'RECEIPT_REJECTED',
  'INSTALLMENT_DUE',
  'INSTALLMENT_LATE',
  'GIFT_READY',
  'GIFT_USED',
  'GIFT_STOPPED',
  'REFERRAL_REWARD',
];
