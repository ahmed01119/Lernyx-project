// Prepares the pages for the phone app (M11), then copies them into both projects:
//   APP_API_ORIGIN=https://lernova.app pnpm --filter mobile sync
// Writes app-config.js, which the website's server makes at run time, and gives the iPhone project
// the version in package.json (Android's build.gradle reads it by itself).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mobile = join(import.meta.dirname, '..');
const pages = join(mobile, '../web/dist/app/browser');
if (!existsSync(join(pages, 'index.html'))) {
  throw new Error('Build the pages first: pnpm --filter web build:app');
}

const { version } = JSON.parse(readFileSync(join(mobile, 'package.json'), 'utf8'));
if (!/^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(version)) throw new Error(`Not a version: ${version}`);

const environment = process.env.APP_ENV ?? 'local';
// On an emulator, `adb reverse tcp:3000 tcp:3000` leads this to the API on the computer.
const api = new URL(process.env.APP_API_ORIGIN ?? 'http://localhost:3000');
if (environment !== 'local' && api.protocol !== 'https:') {
  throw new Error('APP_API_ORIGIN must be https outside this computer');
}
// The stores ask for the privacy policy inside the app; it names who answers for Lernova and how to
// reach them.
if (environment === 'production') {
  for (const name of ['SUPPORT_EMAIL', 'OPERATOR_NAME', 'OPERATOR_ADDRESS']) {
    if (!process.env[name]) throw new Error(`${name} is not set`);
  }
}

// Notifications on the phone need each project's file from the Firebase console (M11.3). Without it
// the app is built all the same, and does not offer them.
const push = {
  ANDROID: existsSync(join(mobile, 'android/app/google-services.json')),
  IOS: existsSync(join(mobile, 'ios/App/App/GoogleService-Info.plist')),
};

const settings = {
  apiOrigin: api.origin,
  environment,
  release: version,
  sentryDsn: process.env.SENTRY_DSN_WEB || undefined,
  supportEmail: process.env.SUPPORT_EMAIL || undefined,
  operatorName: process.env.OPERATOR_NAME || undefined,
  operatorAddress: process.env.OPERATOR_ADDRESS || undefined,
  push,
};
writeFileSync(
  join(pages, 'app-config.js'),
  `window.__LX_CONFIG__ = ${JSON.stringify(settings)};\n`,
);

const project = join(mobile, 'ios/App/App.xcodeproj/project.pbxproj');
if (existsSync(project)) {
  const text = readFileSync(project, 'utf8');
  // The same build number as Android's (build.gradle): each one sent to a store must be higher.
  const [major, minor, patch] = version.split('.').map(Number);
  const build = major * 10000 + minor * 100 + patch;
  const next = text
    .replaceAll(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replaceAll(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`);
  if (next !== text) writeFileSync(project, next);
}

const cap = join(mobile, 'node_modules/@capacitor/cli/bin/capacitor');
execFileSync(process.execPath, [cap, 'sync'], { cwd: mobile, stdio: 'inherit' });
console.log(`Pages for ${settings.apiOrigin} (${environment}), version ${version}`);
const without = Object.keys(push).filter((p) => !push[p]);
if (without.length) console.log(`No phone notifications (no Firebase file): ${without.join(', ')}`);
