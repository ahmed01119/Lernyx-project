import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isAppVersion, parseIdentifier } from '@edu/shared';
import { z } from 'zod';

// `major.minor.patch` of the phone app; unset or empty serves every version.
const appVersion = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().refine(isAppVersion, 'Must be like 1.2.0').default('0.0.0'),
);

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

// The parts of Google's service account file that sending to phones needs.
const firebaseAccount = z.object({
  project_id: z.string().min(1),
  client_email: z.email(),
  private_key: z.string().startsWith('-----BEGIN'),
});

/** JSON, as it is or in base64; unset or empty is none, and anything else fails the check. */
function readJson(value: unknown): unknown {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const text = value.trim();
  try {
    return JSON.parse(text.startsWith('{') ? text : Buffer.from(text, 'base64').toString());
  } catch {
    return 'not JSON';
  }
}

// Every environment variable the API reads, validated once at startup (section 7.1: "Config").
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Where this instance runs. Staging runs the production build (NODE_ENV=production) but may
    // print OTP codes to its log until real delivery is set up (section 16.3).
    APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
    // Release shown in /health and error reports; set by the image build (git commit).
    APP_VERSION: z.string().default('dev'),
    PORT: z.coerce.number().int().positive().default(3000),
    // Address of the web app, used in links inside emails (invitations, …).
    APP_URL: z.url().default('http://localhost:4200'),

    // The oldest phone app still served (M11.1). Older ones are told to update and do nothing else.
    // Apart, since the stores release at different times.
    APP_MIN_VERSION_ANDROID: appVersion,
    APP_MIN_VERSION_IOS: appVersion,

    // Runtime connection: the restricted `edu_app` role, which is subject to row-level security.
    DATABASE_URL: z.url(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    REDIS_URL: z.url(),

    // Signs access tokens (HS256). At least 32 random characters; different per environment.
    JWT_SECRET: z.string().min(32),
    // Secret mixed into OTP hashes, so a leaked database does not reveal codes.
    OTP_PEPPER: z.string().min(32),
    // Encrypts secrets stored in the database (Super Admin TOTP keys). Changing it makes them unreadable.
    DATA_ENCRYPTION_KEY: z.string().min(32),
    // `Secure` flag on auth cookies. Only false for local development over http.
    COOKIE_SECURE: booleanString.default(true),
    // Reverse proxies in front of the API (Caddy, Cloudflare). Needed for the real client IP in
    // rate limits and audit logs. 0 locally; each proxy hop adds one.
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

    // Files on this disk (D77), until they are a day old if there is a far storage. Relative paths
    // start from the API's working folder.
    MEDIA_STORAGE_DIR: z.string().min(1).default('./storage'),
    // The far storage (M12.3): a private S3-compatible bucket the worker moves files to. No bucket:
    // they stay on the disk.
    FILES_S3_BUCKET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    FILES_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
    FILES_S3_REGION: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().default('us-east-1'),
    ),
    FILES_S3_ACCESS_KEY_ID: z.string().optional(),
    FILES_S3_SECRET_ACCESS_KEY: z.string().optional(),

    // Bunny Stream (M12.3c): the worker sends it each video, and it plays from there in several
    // qualities. No library: videos play from our own files. docs/guides/videos-setup.md.
    BUNNY_STREAM_LIBRARY_ID: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().regex(/^\d+$/).optional(),
    ),
    BUNNY_STREAM_API_KEY: z.string().optional(),
    BUNNY_STREAM_HOST: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'A host name alone, without https://')
        .optional(),
    ),
    BUNNY_STREAM_TOKEN_KEY: z.string().optional(),

    // ClamAV (M12.3b): the server the worker sends files to for scanning. Unset: files open unscanned.
    CLAMAV_HOST: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),

    // Live classes (M7.1): the LiveKit server's `wss://` address and its API key. All unset or
    // empty: classes are not offered. docs/guides/live-classes-setup.md.
    LIVEKIT_URL: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.url({ protocol: /^wss?$/ }).optional(),
    ),
    LIVEKIT_API_KEY: z.string().optional(),
    LIVEKIT_API_SECRET: z.string().optional(),

    // Drafting with AI (M10.1). `off`: not offered. `sample`: a stand-in that sends nothing
    // anywhere (never in production). `claude`: the Claude API, with its key.
    AI_MODE: z.enum(['off', 'sample', 'claude']).default('off'),
    ANTHROPIC_API_KEY: z.string().optional(),
    // What AI may cost in a calendar month, for all workspaces together. At the limit, drafting
    // waits for the next month.
    AI_MONTHLY_LIMIT_USD: z.coerce.number().min(0).max(100_000).default(20),
    // The student's assistant (M10.4, D122), apart from AI_MODE: students under 18 talk to AI
    // there, so it stays off until everything under "Before it opens" (requirements 10.79) is done.
    AI_STUDENT_ASSISTANT: z.enum(['off', 'on']).default('off'),
    // Its own share of a month, not counted in AI_MONTHLY_LIMIT_USD, so neither uses up the other.
    AI_ASSISTANT_MONTHLY_LIMIT_USD: z.coerce.number().min(0).max(100_000).default(10),
    // Whoever at Lernova reads conversations closed for a student's safety (D123). Emails to it
    // hold no names and no words.
    SAFETY_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.email().optional()),

    // Whoever at Lernova hears that something is wrong with the platform itself (M12.2, D126).
    ALERT_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.email().optional()),
    // Where the backup service notes its last copy (infra/backup). Unset: nobody watches it.
    BACKUP_STATE_DIR: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

    // The stores' reviewers (M11.6, D125): accounts, by email or mobile number with commas between,
    // whose new devices take REVIEW_CODE instead of a code we send. Set both only during a review.
    REVIEW_ACCOUNTS: z
      .string()
      .default('')
      .transform((text, ctx) =>
        text
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .map((v) => {
            const known = parseIdentifier(v);
            if (!known) ctx.addIssue({ code: 'custom', message: 'Not an email or mobile number' });
            return known?.value ?? '';
          }),
      ),
    REVIEW_CODE: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .regex(/^\d{6}$/, 'Must be 6 digits')
        .optional(),
    ),

    // Logs: readable lines locally, one JSON object per line on servers.
    LOG_FORMAT: z.enum(['pretty', 'json']).default('pretty'),
    // Error reports (Sentry, D55). Unset or empty: reporting is off.
    SENTRY_DSN: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),

    // OTP delivery. `console` prints codes to the API log (development only).
    OTP_WHATSAPP_MODE: z.enum(['console', 'cloud_api']).default('console'),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_OTP_TEMPLATE: z.string().default('lernova_otp'),
    // Template of the weekly summary for parents (M6.3). Unset or empty: parents are not offered it.
    WHATSAPP_WEEK_TEMPLATE: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    WHATSAPP_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default('v23.0'),

    // Notifications on the phone (M11.3). `off`: the app does not offer them. `console`: printed to
    // the worker's log (development only). `firebase`: with the service account file's JSON, as it is
    // or in base64 (one line, easier in an .env file). docs/guides/phone-notifications-setup.md.
    PUSH_MODE: z.enum(['off', 'console', 'firebase']).default('off'),
    FIREBASE_SERVICE_ACCOUNT: z.preprocess(readJson, firebaseAccount.optional()),

    OTP_EMAIL_MODE: z.enum(['console', 'resend']).default('console'),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const require = (key: keyof typeof env, when: string) => {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: `Required when ${when}` });
    };
    if (env.OTP_WHATSAPP_MODE === 'cloud_api') {
      require('WHATSAPP_ACCESS_TOKEN', 'OTP_WHATSAPP_MODE=cloud_api');
      require('WHATSAPP_PHONE_NUMBER_ID', 'OTP_WHATSAPP_MODE=cloud_api');
    }
    if (env.LIVEKIT_URL) {
      require('LIVEKIT_API_KEY', 'LIVEKIT_URL is set');
      require('LIVEKIT_API_SECRET', 'LIVEKIT_URL is set');
    }
    if (env.FILES_S3_BUCKET) {
      require('FILES_S3_ENDPOINT', 'FILES_S3_BUCKET is set');
      require('FILES_S3_ACCESS_KEY_ID', 'FILES_S3_BUCKET is set');
      require('FILES_S3_SECRET_ACCESS_KEY', 'FILES_S3_BUCKET is set');
    }
    if (env.BUNNY_STREAM_LIBRARY_ID) {
      require('BUNNY_STREAM_API_KEY', 'BUNNY_STREAM_LIBRARY_ID is set');
      require('BUNNY_STREAM_HOST', 'BUNNY_STREAM_LIBRARY_ID is set');
      require('BUNNY_STREAM_TOKEN_KEY', 'BUNNY_STREAM_LIBRARY_ID is set');
    }
    if (env.REVIEW_ACCOUNTS.length > 0) require('REVIEW_CODE', 'REVIEW_ACCOUNTS is set');
    else if (env.REVIEW_CODE) {
      ctx.addIssue({
        code: 'custom',
        path: ['REVIEW_ACCOUNTS'],
        message: 'Required when REVIEW_CODE is set',
      });
    }
    if (env.PUSH_MODE === 'firebase') require('FIREBASE_SERVICE_ACCOUNT', 'PUSH_MODE=firebase');
    if (env.AI_MODE === 'claude') require('ANTHROPIC_API_KEY', 'AI_MODE=claude');
    if (env.AI_STUDENT_ASSISTANT === 'on' && env.AI_MODE === 'off') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_STUDENT_ASSISTANT'],
        message: 'The student assistant needs AI_MODE',
      });
    }
    if (env.OTP_EMAIL_MODE === 'resend') {
      require('RESEND_API_KEY', 'OTP_EMAIL_MODE=resend');
      require('EMAIL_FROM', 'OTP_EMAIL_MODE=resend');
    }
    if (env.APP_ENV === 'production') {
      require('ALERT_EMAIL', 'APP_ENV=production');
      require('CLAMAV_HOST', 'APP_ENV=production');
      if (env.AI_STUDENT_ASSISTANT === 'on') require('SAFETY_EMAIL', 'AI_STUDENT_ASSISTANT=on');
      if (env.AI_MODE === 'sample') {
        ctx.addIssue({
          code: 'custom',
          path: ['AI_MODE'],
          message: 'The stand-in for AI is not allowed in production',
        });
      }
      if (env.PUSH_MODE === 'console') {
        ctx.addIssue({
          code: 'custom',
          path: ['PUSH_MODE'],
          message: 'Printing notifications is not allowed in production',
        });
      }
      if (env.OTP_WHATSAPP_MODE === 'console' || env.OTP_EMAIL_MODE === 'console') {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_WHATSAPP_MODE'],
          message: 'Console OTP delivery is not allowed in production',
        });
      }
    }
    if (env.APP_ENV !== 'local' && env.NODE_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['NODE_ENV'],
        message: `Must be production when APP_ENV=${env.APP_ENV}`,
      });
    }
    if (env.NODE_ENV === 'production') {
      if (env.LIVEKIT_URL?.startsWith('ws:')) {
        ctx.addIssue({
          code: 'custom',
          path: ['LIVEKIT_URL'],
          message: 'Must be wss:// in production',
        });
      }
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: 'custom',
          path: ['COOKIE_SECURE'],
          message: 'Must be true in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/**
 * Loads the repository's local `.env` into `process.env` during development.
 * Searches upward from the working directory, so it works from the repo root and from `apps/api`.
 * Production gets its variables from the platform, never from a file.
 */
export function loadLocalEnvFile(startDir: string = process.cwd()): void {
  if (process.env['NODE_ENV'] === 'production') return;
  let dir = startDir;
  for (let depth = 0; depth < 4; depth++) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}
