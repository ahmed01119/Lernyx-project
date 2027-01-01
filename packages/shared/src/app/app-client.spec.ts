import { describe, expect, it } from 'vitest';
import { isAppVersion, meetsAppVersion } from './app-client.js';

describe('meetsAppVersion', () => {
  it('compares part by part, as numbers', () => {
    expect(meetsAppVersion('1.0.0', '1.0.0')).toBe(true);
    expect(meetsAppVersion('1.10.0', '1.9.9')).toBe(true);
    expect(meetsAppVersion('2.0.0', '1.9.9')).toBe(true);
    expect(meetsAppVersion('1.2.3', '1.2.4')).toBe(false);
    expect(meetsAppVersion('1.9.9', '2.0.0')).toBe(false);
  });

  it('counts anything that is not a version as older', () => {
    expect(meetsAppVersion('', '0.0.0')).toBe(false);
    expect(meetsAppVersion('1.2', '1.0.0')).toBe(false);
    expect(isAppVersion('1.2.3')).toBe(true);
    expect(isAppVersion('1.2.3-beta')).toBe(false);
  });
});
