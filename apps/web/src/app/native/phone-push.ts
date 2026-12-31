import { type Channel, FirebaseMessaging } from '@capacitor-firebase/messaging';
import { Preferences } from '@capacitor/preferences';
import type { AppPlatform } from '@edu/shared';
import type { PhonePush } from '../core/native/native-app';

const OFF = 'push-off';
/** The API sends to it (push.senders.ts), and AndroidManifest.xml names it. */
const CHANNEL = 'news';
const REGISTER_MS = 20_000;

/** Firebase on this phone. Only made when the app was built with its Firebase file. */
export function phonePush(platform: AppPlatform): PhonePush {
  return {
    async permission() {
      // Without Google's services the calls below would never answer.
      if (!(await FirebaseMessaging.isAvailable()).isAvailable) return 'none';
      const { receive } = await FirebaseMessaging.checkPermissions();
      return receive === 'prompt-with-rationale' ? 'prompt' : receive;
    },
    async ask() {
      return (await FirebaseMessaging.requestPermissions()).receive === 'granted';
    },
    async register(name) {
      if (platform === 'ANDROID') {
        const channel: Channel = { id: CHANNEL, name, importance: 4, vibration: true };
        await FirebaseMessaging.createChannel({ ...channel, lights: false, visibility: 1 });
      }
      return installationId();
    },
    async turnedOff() {
      return (await Preferences.get({ key: OFF })).value === '1';
    },
    async setTurnedOff(off) {
      if (off) await Preferences.set({ key: OFF, value: '1' });
      else await Preferences.remove({ key: OFF });
    },
    onOpened(then) {
      // Kept by the plugin until somebody listens, so one that started the app is not missed.
      void FirebaseMessaging.addListener('notificationActionPerformed', ({ notification }) => {
        const id = (notification.data as { notification?: unknown } | undefined)?.notification;
        then(typeof id === 'string' ? id : null);
      });
    },
    onReceived(then) {
      void FirebaseMessaging.addListener('notificationReceived', () => then());
    },
    async clear() {
      await FirebaseMessaging.removeAllDeliveredNotifications();
    },
  };
}

/** Comes as an event after every registering. */
async function installationId(): Promise<string> {
  let done: (id: string) => void = () => undefined;
  const id = new Promise<string>((resolve) => (done = resolve));
  const listener = await FirebaseMessaging.addListener('registered', (e) => done(e.installationId));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await FirebaseMessaging.register();
    return await Promise.race([
      id,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error('Firebase did not answer')), REGISTER_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await listener.remove();
  }
}
