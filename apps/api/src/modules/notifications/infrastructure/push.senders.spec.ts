import { createVerify, generateKeyPairSync } from 'node:crypto';
import { FirebasePushSender } from './push.senders.js';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  project_id: 'lernova-test',
  client_email: 'push@lernova-test.example',
  private_key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
};
const message = {
  installationId: 'installation-1',
  notificationId: '0198c0de-0000-7000-8000-000000000001',
  title: 'صُحّح واجبك',
  body: 'مستر هاني',
  ttlSeconds: 1800,
};

function firebase(...answers: [number, object][]) {
  const fetchFn = vi.fn<typeof fetch>().mockImplementation((url) => {
    if ((url as string).includes('oauth2')) {
      return Promise.resolve(Response.json({ access_token: 'google-token', expires_in: 3600 }));
    }
    const [status, body] = answers.shift() ?? [200, {}];
    return Promise.resolve(Response.json(body, { status }));
  });
  return { fetchFn, sender: new FirebasePushSender(account, fetchFn) };
}
const refused = (errorCode: string) => ({
  error: {
    details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }],
  },
});

describe('FirebasePushSender', () => {
  it('signs in once with the service account, then sends', async () => {
    const { fetchFn, sender } = firebase();
    expect(await Promise.all([sender.send(message), sender.send(message)])).toEqual([
      'SENT',
      'SENT',
    ]);
    const calls = fetchFn.mock.calls.map(([url, init]) => ({ url: url as string, init: init! }));
    const [signIn, ...others] = calls.filter((c) => c.url.includes('oauth2'));
    expect(others).toEqual([]);

    const jwt = (signIn.init.body as URLSearchParams).get('assertion')!;
    const [head, claims, signature] = jwt.split('.');
    expect(
      createVerify('RSA-SHA256')
        .update(`${head}.${claims}`)
        .verify(keys.publicKey, signature, 'base64url'),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: account.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    });

    const send = calls.find((c) => c.url.includes('fcm'))!;
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/lernova-test/messages:send');
    expect(send.init.headers).toMatchObject({ Authorization: 'Bearer google-token' });
    const body = JSON.parse(send.init.body as string);
    expect(body.message).toMatchObject({
      fid: message.installationId,
      notification: { title: message.title, body: message.body },
      data: { notification: message.notificationId },
      android: { ttl: '1800s', notification: { channel_id: 'news' } },
    });
  });

  it('tells a removed app from a busy Firebase and from our own mistakes', async () => {
    const { sender } = firebase(
      [404, refused('UNREGISTERED')],
      [503, refused('UNAVAILABLE')],
      [429, refused('QUOTA_EXCEEDED')],
      [403, refused('SENDER_ID_MISMATCH')],
      [401, refused('THIRD_PARTY_AUTH_ERROR')],
      [400, refused('INVALID_ARGUMENT')],
    );
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await sender.send(message));
    expect(results).toEqual(['GONE', 'RETRY', 'RETRY', 'REFUSED', 'REFUSED', 'REFUSED']);
  });

  it('asks Google again when its token stops working, and survives no connection', async () => {
    const { fetchFn, sender } = firebase([401, { error: { status: 'UNAUTHENTICATED' } }]);
    expect(await sender.send(message)).toBe('RETRY');
    expect(await sender.send(message)).toBe('SENT');
    expect(fetchFn.mock.calls.filter(([url]) => (url as string).includes('oauth2'))).toHaveLength(
      2,
    );
    fetchFn.mockRejectedValueOnce(new Error('offline'));
    expect(await sender.send(message)).toBe('RETRY');
  });
});
