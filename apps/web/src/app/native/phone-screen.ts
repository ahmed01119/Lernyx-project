import { registerPlugin } from '@capacitor/core';
import type { AppPlatform } from '@edu/shared';
import type { PhoneScreen } from '../core/native/native-app';

/** apps/mobile/android, PhoneScreenPlugin.java. */
const Android = registerPlugin<{ set(ask: PhoneScreen): Promise<void> }>('PhoneScreen');

export function phoneScreen(platform: AppPlatform): (ask: PhoneScreen) => Promise<void> {
  if (platform === 'ANDROID') return (ask) => Android.set(ask);

  // An iPhone keeps the screen on by the web's own means, and forgets it when the app is left.
  let awake = false;
  let lock: WakeLockSentinel | null = null;
  const apply = async () => {
    if (!awake) {
      await lock?.release();
      lock = null;
    } else if (document.visibilityState === 'visible' && (!lock || lock.released)) {
      lock = await navigator.wakeLock.request('screen');
    }
  };
  document.addEventListener('visibilitychange', () => void apply().catch(() => undefined));
  return (ask) => {
    awake = ask.awake;
    return apply();
  };
}
