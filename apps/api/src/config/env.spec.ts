import { parseEnv } from './env.js';

describe('parseEnv', () => {
  it('applies defaults and coerces numbers', () => {
    const env = parseEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', PORT: '3100' });
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 3100, DATABASE_POOL_MAX: 10 });
  });

  it('fails fast when a required variable is missing', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects an invalid value', () => {
    expect(() => parseEnv({ DATABASE_URL: 'postgres://localhost/db', PORT: 'abc' })).toThrow(
      /PORT/,
    );
  });
});
