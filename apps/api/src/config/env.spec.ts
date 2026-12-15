import { parseEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(32),
  OTP_PEPPER: 'y'.repeat(32),
  DATA_ENCRYPTION_KEY: 'k'.repeat(32),
};

describe('parseEnv', () => {
  it('applies defaults and coerces values', () => {
    const env = parseEnv({ ...base, PORT: '3100', COOKIE_SECURE: 'false' });
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3100,
      DATABASE_POOL_MAX: 10,
      COOKIE_SECURE: false,
      OTP_WHATSAPP_MODE: 'console',
    });
  });

  it('fails fast when a required variable is missing', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects an invalid value', () => {
    expect(() => parseEnv({ ...base, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('rejects short secrets', () => {
    expect(() => parseEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('requires WhatsApp credentials when sending real messages', () => {
    expect(() => parseEnv({ ...base, OTP_WHATSAPP_MODE: 'cloud_api' })).toThrow(
      /WHATSAPP_ACCESS_TOKEN/,
    );
  });

  it('refuses console OTP delivery in production', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });
});
