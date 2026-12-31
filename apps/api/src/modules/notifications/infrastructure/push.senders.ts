import { createSign } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.js';
import type { PushMessage, PushResult, PushSender } from '../application/push-sender.port.js';

/** The part of Google's service account file that sending needs. */
export interface FirebaseAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** The Android channel the app makes (apps/web, native/phone-push.ts). */
const CHANNEL = 'news';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 10_000;

/** Notifications on the phone are not set up. */
class NoPushSender implements PushSender {
  readonly ready = false;
  send(): Promise<PushResult> {
    return Promise.resolve('REFUSED');
  }
}

/** Development stand-in: prints it to the log (refused in production by config). */
class ConsolePushSender implements PushSender {
  readonly ready = true;
  private readonly logger = new Logger('DevPush');

  send(m: PushMessage): Promise<PushResult> {
    this.logger.warn(`To phone ${m.installationId.slice(0, 8)}: ${m.title} | ${m.body}`);
    return Promise.resolve('SENT');
  }
}

/** Firebase Cloud Messaging, HTTP v1: it reaches Android itself, and iPhones through Apple. */
export class FirebasePushSender implements PushSender {
  readonly ready = true;
  private readonly logger = new Logger(FirebasePushSender.name);
  private token: { value: string; until: number } | null = null;
  private asking: Promise<string> | null = null;

  constructor(
    private readonly account: FirebaseAccount,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(m: PushMessage): Promise<PushResult> {
    try {
      const res = await this.fetchFn(
        `https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${await this.accessToken()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message: toFirebase(m) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (res.ok) {
        await res.body?.cancel();
        return 'SENT';
      }
      return this.refusal(res.status, await res.text());
    } catch (e) {
      this.logger.warn(`Not sent: ${e instanceof Error ? e.message : String(e)}`);
      return 'RETRY';
    }
  }

  private refusal(status: number, body: string): PushResult {
    const code = /"errorCode":\s*"([A-Z_]+)"/.exec(body)?.[1];
    if (code === 'UNREGISTERED') return 'GONE';
    if (status === 429 || status >= 500) return 'RETRY';
    if (status === 401 && code !== 'THIRD_PARTY_AUTH_ERROR') {
      this.token = null;
      return 'RETRY';
    }
    // Something in our setup: the account, the project, or Apple's key in Firebase.
    this.logger.error(`Firebase refused a notification: ${status} ${code ?? ''}`);
    return 'REFUSED';
  }

  /** Google's, good for an hour. Everyone who needs it meanwhile waits for one request. */
  private accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.until) return Promise.resolve(this.token.value);
    this.asking ??= this.newToken().finally(() => (this.asking = null));
    return this.asking;
  }

  private async newToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const claim = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
      iss: this.account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign('RSA-SHA256')
      .update(claim)
      .sign(this.account.private_key, 'base64url');
    const res = await this.fetchFn(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${claim}.${signature}`,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Google refused the service account: ${res.status}`);
    const answer = (await res.json()) as { access_token: string; expires_in: number };
    this.token = {
      value: answer.access_token,
      until: Date.now() + (answer.expires_in - 300) * 1000,
    };
    return answer.access_token;
  }
}

function toFirebase(m: PushMessage) {
  return {
    fid: m.installationId,
    notification: { title: m.title, body: m.body },
    data: { notification: m.notificationId },
    android: {
      priority: 'high',
      ttl: `${m.ttlSeconds}s`,
      // The same one again takes the place of the first on the phone.
      notification: { channel_id: CHANNEL, tag: m.notificationId },
    },
    apns: {
      headers: {
        'apns-collapse-id': m.notificationId,
        'apns-expiration': String(Math.floor(Date.now() / 1000) + m.ttlSeconds),
      },
      payload: { aps: { sound: 'default' } },
    },
  };
}

export function pushSenderFromEnv(env: Env): PushSender {
  if (env.PUSH_MODE === 'firebase') return new FirebasePushSender(env.FIREBASE_SERVICE_ACCOUNT!);
  return env.PUSH_MODE === 'console' ? new ConsolePushSender() : new NoPushSender();
}
