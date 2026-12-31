// Makes the file Google Play takes (M11.6), signed with the upload key:
//   APP_API_ORIGIN=https://… SUPPORT_EMAIL=… OPERATOR_NAME=… OPERATOR_ADDRESS=… \
//     ANDROID_KEYSTORE=<file> ANDROID_KEYSTORE_PASSWORD=… pnpm --filter mobile release:android
// How to make the key, and what else the store asks: docs/guides/app-publishing.md.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const mobile = join(import.meta.dirname, '..');
const need = [
  'APP_API_ORIGIN',
  'SUPPORT_EMAIL',
  'OPERATOR_NAME',
  'OPERATOR_ADDRESS',
  'ANDROID_KEYSTORE',
  'ANDROID_KEYSTORE_PASSWORD',
];
const missing = need.filter((name) => !process.env[name]);
if (missing.length) throw new Error(`Not set: ${missing.join(', ')}`);
const key = process.env.ANDROID_KEYSTORE;
if (!isAbsolute(key) || !existsSync(key)) throw new Error('ANDROID_KEYSTORE: no such full path');

const env = { ...process.env, APP_ENV: 'production' };
const run = (command, cwd) => execFileSync(command, { cwd, env, stdio: 'inherit', shell: true });
run('pnpm --filter web build:app', join(mobile, '../..'));
// Copies the pages anew, so nothing of a test build stays in them.
run('node scripts/web.mjs', mobile);
const gradle = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
run(`${gradle} bundleRelease`, join(mobile, 'android'));

const { version } = JSON.parse(readFileSync(join(mobile, 'package.json'), 'utf8'));
const out = join(mobile, 'release');
mkdirSync(out, { recursive: true });
const file = join(out, `lernova-${version}.aab`);
copyFileSync(join(mobile, 'android/app/build/outputs/bundle/release/app-release.aab'), file);
console.log(`For Google Play: ${file}`);
