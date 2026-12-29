import { SecretBox } from '../../../common/crypto/secret-box.js';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totpCode,
  totpStep,
  totpUri,
  verifyTotp,
} from './totp.js';

// RFC 6238 appendix B test secret ("12345678901234567890" in ASCII), SHA-1.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 6238 test vectors (last 6 digits)', () => {
    expect(totpCode(RFC_SECRET, totpStep(59_000))).toBe('287082');
    expect(totpCode(RFC_SECRET, totpStep(1_111_111_109_000))).toBe('081804');
    expect(totpCode(RFC_SECRET, totpStep(2_000_000_000_000))).toBe('279037');
  });

  it('accepts one step of clock drift and refuses replays', () => {
    const now = 1_765_000_000_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, null)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', now, null)).toBeNull();
  });

  it('round-trips base32 and builds an authenticator URI', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(totpUri(secret, 'admin@lernova.app')).toBe(
      `otpauth://totp/Lernova%3Aadmin%40lernova.app?secret=${secret}&issuer=Lernova&algorithm=SHA1&digits=6&period=30`,
    );
  });
});

describe('SecretBox', () => {
  it('encrypts with a fresh nonce and decrypts only with the same key', () => {
    const box = new SecretBox('a'.repeat(32));
    const sealed = box.encrypt('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.encrypt('JBSWY3DPEHPK3PXP')).not.toBe(sealed);
    expect(box.decrypt(sealed)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => new SecretBox('b'.repeat(32)).decrypt(sealed)).toThrow();
  });
});
