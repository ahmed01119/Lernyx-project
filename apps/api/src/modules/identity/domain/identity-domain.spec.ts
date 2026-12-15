import { checkPassword } from './password-policy.js';
import { generateOtpCode, maskDestination } from './otp-policy.js';
import { deviceLimitFor, sessionLifetimeFor } from './account-policy.js';

describe('checkPassword', () => {
  it('accepts a reasonable password', () => {
    expect(checkPassword('kitab-el-fizya-2026')).toBeNull();
  });

  it('rejects short, common and repeated passwords', () => {
    expect(checkPassword('abc123')).toBe('PASSWORD_TOO_SHORT');
    expect(checkPassword('Password123')).toBe('PASSWORD_TOO_COMMON');
    expect(checkPassword('zzzzzzzzzz')).toBe('PASSWORD_TOO_COMMON');
  });

  it("rejects the user's own phone or email name", () => {
    expect(checkPassword('01012345678', ['+201012345678'])).toBe('PASSWORD_TOO_COMMON');
    expect(checkPassword('sara.ahmed!', ['sara.ahmed@gmail.com'])).toBe('PASSWORD_TOO_COMMON');
  });
});

describe('OTP policy', () => {
  it('generates six digits', () => {
    for (let i = 0; i < 50; i++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it('masks destinations', () => {
    expect(maskDestination('+201012345678')).toBe('+2010******78');
    expect(maskDestination('sara@gmail.com')).toBe('s***@gmail.com');
  });
});

describe('account policy', () => {
  it('caps student devices and sessions, not staff', () => {
    expect(deviceLimitFor({ isStaff: false })).toBe(4);
    expect(deviceLimitFor({ isStaff: true })).toBeNull();
    expect(sessionLifetimeFor({ isStaff: false })).toBe(60 * 86400);
    expect(sessionLifetimeFor({ isStaff: true })).toBe(14 * 86400);
  });
});
