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

  it('reads an empty weekly-summary template as none', () => {
    expect(
      parseEnv({ ...base, WHATSAPP_WEEK_TEMPLATE: '' }).WHATSAPP_WEEK_TEMPLATE,
    ).toBeUndefined();
  });

  it('needs the whole LiveKit setup or none, over wss on servers', () => {
    const live = { LIVEKIT_API_KEY: 'key', LIVEKIT_API_SECRET: 'secret' };
    expect(parseEnv({ ...base, LIVEKIT_URL: '' }).LIVEKIT_URL).toBeUndefined();
    expect(() => parseEnv({ ...base, LIVEKIT_URL: 'wss://x.livekit.cloud' })).toThrow(
      /LIVEKIT_API_KEY/,
    );
    const local = { ...base, ...live, LIVEKIT_URL: 'ws://localhost:7880' };
    expect(parseEnv(local).LIVEKIT_URL).toBe('ws://localhost:7880');
    expect(() => parseEnv({ ...local, NODE_ENV: 'production', APP_ENV: 'staging' })).toThrow(/wss/);
  });

  it('reads the Firebase account as JSON or base64, and needs it to send', () => {
    const account = {
      project_id: 'p',
      client_email: 'a@b.example',
      private_key: '-----BEGIN PRIVATE KEY-----x',
    };
    const json = JSON.stringify(account);
    const read = (value: string) =>
      parseEnv({ ...base, PUSH_MODE: 'firebase', FIREBASE_SERVICE_ACCOUNT: value })
        .FIREBASE_SERVICE_ACCOUNT;
    expect(read(json)).toEqual(account);
    expect(read(Buffer.from(json).toString('base64'))).toEqual(account);
    for (const bad of ['', 'nonsense', '{"project_id":"p"}']) {
      expect(() => read(bad)).toThrow(/FIREBASE_SERVICE_ACCOUNT/);
    }
    expect(parseEnv(base).PUSH_MODE).toBe('off');
  });

  it('keeps AI off until it is set up, and never uses the stand-in in production', () => {
    expect(parseEnv(base)).toMatchObject({ AI_MODE: 'off', AI_MONTHLY_LIMIT_USD: 20 });
    expect(() => parseEnv({ ...base, AI_MODE: 'claude' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(parseEnv({ ...base, AI_MODE: 'claude', ANTHROPIC_API_KEY: 'key' }).AI_MODE).toBe(
      'claude',
    );
    expect(() =>
      parseEnv({ ...base, AI_MODE: 'sample', NODE_ENV: 'production', APP_ENV: 'production' }),
    ).toThrow(/stand-in/);
  });

  it("takes the reviewers' accounts and their code together, or neither", () => {
    expect(parseEnv({ ...base, REVIEW_ACCOUNTS: '', REVIEW_CODE: '' })).toMatchObject({
      REVIEW_ACCOUNTS: [],
    });
    const both = { ...base, REVIEW_ACCOUNTS: ' A@Example.com, 01012345678', REVIEW_CODE: '482913' };
    expect(parseEnv(both).REVIEW_ACCOUNTS).toEqual(['a@example.com', '+201012345678']);
    expect(() => parseEnv({ ...both, REVIEW_CODE: '' })).toThrow(/REVIEW_CODE/);
    expect(() => parseEnv({ ...both, REVIEW_ACCOUNTS: '' })).toThrow(/REVIEW_ACCOUNTS/);
    expect(() => parseEnv({ ...both, REVIEW_CODE: '1234' })).toThrow(/REVIEW_CODE/);
    expect(() => parseEnv({ ...both, REVIEW_ACCOUNTS: 'nobody' })).toThrow(/REVIEW_ACCOUNTS/);
  });

  it('refuses console OTP delivery in production', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', APP_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });

  it('needs somebody to hear of danger before the student assistant is on in production', () => {
    const live = { ...base, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => parseEnv({ ...live, AI_STUDENT_ASSISTANT: 'on' })).toThrow(/SAFETY_EMAIL/);
    expect(() => parseEnv(live)).not.toThrow(/SAFETY_EMAIL/);
    expect(parseEnv({ ...base, SAFETY_EMAIL: '' }).SAFETY_EMAIL).toBeUndefined();
    expect(() => parseEnv({ ...base, SAFETY_EMAIL: 'x' })).toThrow(/SAFETY_EMAIL/);
  });

  it('needs somebody to hear of a missing backup in production', () => {
    const live = { ...base, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => parseEnv(live)).toThrow(/ALERT_EMAIL/);
    expect(() => parseEnv({ ...live, ALERT_EMAIL: 'ops@example.com' })).not.toThrow(/ALERT_EMAIL/);
    expect(parseEnv({ ...base, ALERT_EMAIL: '' }).ALERT_EMAIL).toBeUndefined();
    // Nor does it start where nobody scans the files (M12.3b).
    expect(() => parseEnv(live)).toThrow(/CLAMAV_HOST/);
  });

  it('takes the far storage whole or not at all', () => {
    const far = { ...base, FILES_S3_BUCKET: 'files', FILES_S3_ENDPOINT: 'https://s3.example.com' };
    expect(() => parseEnv(far)).toThrow(/FILES_S3_ACCESS_KEY_ID/);
    expect(
      parseEnv({ ...far, FILES_S3_ACCESS_KEY_ID: 'a', FILES_S3_SECRET_ACCESS_KEY: 'b' }),
    ).toMatchObject({ FILES_S3_BUCKET: 'files', FILES_S3_REGION: 'us-east-1' });
    // As compose passes what is not set.
    expect(
      parseEnv({ ...base, FILES_S3_BUCKET: '', FILES_S3_ENDPOINT: '', FILES_S3_REGION: '' })
        .FILES_S3_BUCKET,
    ).toBeUndefined();
  });

  it('allows console OTP delivery on staging, which runs the production build', () => {
    const env = parseEnv({ ...base, NODE_ENV: 'production', APP_ENV: 'staging' });
    expect(env).toMatchObject({ APP_ENV: 'staging', OTP_WHATSAPP_MODE: 'console' });
  });

  it('requires the production build outside local development', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'staging' })).toThrow(/Must be production/);
  });

  it('reads the server settings: proxies, log format, error reporting', () => {
    const env = parseEnv({
      ...base,
      TRUST_PROXY: '2',
      LOG_FORMAT: 'json',
      SENTRY_DSN: 'https://key@o1.ingest.de.sentry.io/2',
    });
    expect(env).toMatchObject({ TRUST_PROXY: 2, LOG_FORMAT: 'json', APP_ENV: 'local' });
    expect(() => parseEnv({ ...base, SENTRY_DSN: 'not a url' })).toThrow(/SENTRY_DSN/);
    expect(parseEnv({ ...base, SENTRY_DSN: '' }).SENTRY_DSN).toBeUndefined();
  });

  it('wants all of the video service or none of it (M12.3c)', () => {
    const videos = {
      BUNNY_STREAM_LIBRARY_ID: '42',
      BUNNY_STREAM_API_KEY: 'a',
      BUNNY_STREAM_HOST: 'vz-1a-2b.b-cdn.net',
      BUNNY_STREAM_TOKEN_KEY: 'b',
    };
    expect(parseEnv({ ...base, ...videos }).BUNNY_STREAM_HOST).toBe('vz-1a-2b.b-cdn.net');
    const empty = Object.fromEntries(Object.keys(videos).map((key) => [key, '']));
    expect(parseEnv({ ...base, ...empty }).BUNNY_STREAM_LIBRARY_ID).toBeUndefined();
    for (const key of Object.keys(videos).slice(1)) {
      expect(() => parseEnv({ ...base, ...videos, [key]: '' })).toThrow(key);
    }
    expect(() =>
      parseEnv({ ...base, ...videos, BUNNY_STREAM_HOST: 'https://vz-1.b-cdn.net' }),
    ).toThrow('BUNNY_STREAM_HOST');
  });
});
