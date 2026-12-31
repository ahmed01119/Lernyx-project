import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import { App } from '@capacitor/app';
import { AppLauncher } from '@capacitor/app-launcher';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import type { AppPlatform } from '@edu/shared';
import type { NativeApp } from '../core/native/native-app';
import { phonePush } from './phone-push';
import { phoneScreen } from './phone-screen';

/** apps/mobile/android, PhoneCameraPlugin.java. */
const PhoneCamera = registerPlugin<{ allowed(): Promise<{ allowed: boolean }> }>('PhoneCamera');

const TOKEN = 'refresh-token';
const DEVICE = 'device-id';
/** Kept with the app itself: gone once it is removed, unlike the iPhone's keychain. */
const INSTALLED = 'installed';

/** A name for the account's list of devices: Android says the model, an iPhone only what it is. */
export function phoneLabel(platform: AppPlatform, userAgent: string): string {
  if (platform === 'IOS') return /iPad/.test(userAgent) ? 'Lernova · iPad' : 'Lernova · iPhone';
  const model = /Android [^;)]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(userAgent)?.[1];
  return model && model !== 'K' ? `Lernova · ${model}`.slice(0, 80) : 'Lernova · Android';
}

/** The phone the app runs on, read once before the pages start. */
export async function readPhone(
  apiOrigin: string,
  firebase: Partial<Record<AppPlatform, boolean>> = {},
): Promise<NativeApp> {
  const platform: AppPlatform = Capacitor.getPlatform() === 'ios' ? 'IOS' : 'ANDROID';
  // Readable while the phone is in use only, and never moved to another phone.
  await SecureStorage.setDefaultKeychainAccess(KeychainAccess.whenUnlockedThisDeviceOnly);
  await SecureStorage.setKeyPrefix('lernova.');

  if (!(await Preferences.get({ key: INSTALLED })).value) {
    // An iPhone keeps the keychain after the app is removed: a new install starts signed out. The
    // device's id stays, so the same phone does not count twice among the account's four (D9).
    await SecureStorage.removeItem(TOKEN);
    await Preferences.set({ key: INSTALLED, value: '1' });
  }
  let id = await SecureStorage.getItem(DEVICE);
  if (!id) {
    id = crypto.randomUUID().replaceAll('-', '');
    await SecureStorage.setItem(DEVICE, id);
  }

  const { version } = await App.getInfo();
  return {
    platform,
    version,
    apiOrigin,
    // Without its Firebase file the plugin would crash the app.
    push: firebase[platform] ? phonePush(platform) : null,
    device: { id, label: phoneLabel(platform, navigator.userAgent) },
    readToken: () => SecureStorage.getItem(TOKEN),
    saveToken: (token) =>
      token ? SecureStorage.setItem(TOKEN, token) : SecureStorage.removeItem(TOKEN),
    setScreen: phoneScreen(platform),
    // Only Android's own button asks (PhotoButton).
    cameraAllowed: async () => platform !== 'ANDROID' || (await PhoneCamera.allowed()).allowed,
    openOutside: async (url) => {
      await AppLauncher.openUrl({ url });
    },
  };
}
