import { describe, expect, it } from 'vitest';
import { ownPlatformSchema, platformAddressSchema } from './own-platform.schemas.js';

describe('platform addresses', () => {
  it('takes lower-case letters, digits and single hyphens, 3 to 30', () => {
    expect(platformAddressSchema.parse(' Hany-Physics2 ')).toBe('hany-physics2');
    for (const bad of ['ab', 'a'.repeat(31), 'hany--x', '-hany', 'hany_x', 'هاني']) {
      expect(platformAddressSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('refuses names the platform uses itself', () => {
    for (const word of ['admin', 'www', 'api', 'cdn', 'staging', 'mail']) {
      expect(platformAddressSchema.safeParse(word).error?.issues[0]?.message).toBe('SLUG_RESERVED');
    }
  });

  it('allows only the tested colours', () => {
    const form = { version: 0, name: 'Hany', address: 'hany', color: 'blue' };
    expect(ownPlatformSchema.safeParse(form).success).toBe(true);
    expect(ownPlatformSchema.safeParse({ ...form, color: '#123456' }).success).toBe(false);
  });
});
