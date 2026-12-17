import type { DeviceInfo } from '@edu/shared';

/** localStorage key of this browser's device id (section 10.2). */
export const DEVICE_STORAGE_KEY = 'lx.device';

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** A short, readable label for device lists, e.g. "Chrome on Windows". */
export function describeUserAgent(ua: string): string {
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? 'Browser';
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  return os ? `${browser} on ${os}` : browser;
}

/** The device this browser registers as. The id is created once and kept in localStorage. */
export function webDevice(storage: Storage, userAgent: string): DeviceInfo {
  let id = storage.getItem(DEVICE_STORAGE_KEY);
  if (!id || id.length < 16) {
    id = crypto.randomUUID().replaceAll('-', '');
    storage.setItem(DEVICE_STORAGE_KEY, id);
  }
  return { id, platform: 'WEB', label: describeUserAgent(userAgent) };
}
