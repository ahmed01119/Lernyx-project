import { bootstrapApplication } from '@angular/platform-browser';
import { SplashScreen } from '@capacitor/splash-screen';
import { startErrorReporting } from './app/core/observability/sentry';
import { readPhone } from './app/native/capacitor-app';
import { nativeConfig } from './app/native/native.config';
import { NativeRoot } from './app/native/native-root';

// The phone app (M11). app-config.js is written by apps/mobile/scripts/web.mjs.
async function start(): Promise<void> {
  const settings = window.__LX_CONFIG__;
  if (!settings?.apiOrigin) throw new Error('app-config.js has no apiOrigin');
  const [reporting, phone] = await Promise.all([
    startErrorReporting(settings).catch(() => []),
    readPhone(settings.apiOrigin, settings.push),
  ]);
  const config = nativeConfig(phone);
  await bootstrapApplication(NativeRoot, {
    ...config,
    providers: [...config.providers, ...reporting],
  });
}

start()
  .catch((err) => console.error(err))
  .finally(() => void SplashScreen.hide());
