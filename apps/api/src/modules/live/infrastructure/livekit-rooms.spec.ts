import { TokenVerifier } from 'livekit-server-sdk';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/env.js';
import { LiveKitRooms } from './livekit-rooms.js';

const SECRET = 'a-secret-long-enough-for-signing-0123456789';
const env = (url?: string) =>
  ({ LIVEKIT_URL: url, LIVEKIT_API_KEY: 'key', LIVEKIT_API_SECRET: SECRET }) as Env;

describe('LiveKitRooms tickets', () => {
  const rooms = new LiveKitRooms(env('wss://live.test'));
  const claims = async (host: boolean) => {
    const { url, token } = await rooms.ticket('live-1', { identity: 'u1', name: 'Mona', host });
    expect(url).toBe('wss://live.test');
    return new TokenVerifier('key', SECRET).verify(token);
  };

  it('lets a listener into one room only, to listen', async () => {
    const c = await claims(false);
    expect(c.sub).toBe('u1');
    expect(c.video).toMatchObject({
      room: 'live-1',
      roomJoin: true,
      canPublish: false,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    expect(c.video?.roomAdmin).toBeUndefined();
    expect(c.attributes?.['role']).toBeUndefined();
  });

  it('marks a host, who may publish', async () => {
    const c = await claims(true);
    expect(c.video?.canPublish).toBe(true);
    expect(c.attributes?.['role']).toBe('host');
  });

  it('is off without a server', async () => {
    const off = new LiveKitRooms(env());
    expect(off.ready).toBe(false);
    await expect(off.open('live-1')).rejects.toMatchObject({ code: 'LIVE_NOT_READY' });
  });
});
