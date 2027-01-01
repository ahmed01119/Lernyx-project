import { once } from 'node:events';
import { connect } from 'node:net';

/** What the scanner made of a file. */
export type ScanResult = { clean: true } | { clean: false; found: string };

/** The scanner answered that it could not scan this file; the next one may be fine. */
export class ScanFailed extends Error {}

/** Between two signs of life. A large PDF takes seconds, and loading new signatures about a minute. */
const SILENCE_MS = 180_000;
const MAX_ANSWER = 4096;

/**
 * Sends bytes to ClamAV's daemon and reads its answer (the INSTREAM command: each piece after its
 * length, then a length of zero). Throws when the daemon cannot be reached.
 */
export async function scanWithClamAv(
  server: { host: string; port: number },
  bytes: AsyncIterable<Uint8Array>,
): Promise<ScanResult> {
  const socket = connect(server.port, server.host);
  socket.setTimeout(SILENCE_MS, () => socket.destroy(new Error('ClamAV did not answer')));
  let answer = '';
  const answered = new Promise<void>((done, fail) => {
    socket.on('data', (part: Buffer) => {
      if (answer.length < MAX_ANSWER) answer += part.toString('utf8');
    });
    socket.on('error', fail);
    socket.on('close', () => done());
  });
  // Awaited below, after sending: a connection lost meanwhile is not an unhandled rejection.
  answered.catch(() => undefined);
  const send = async (part: Uint8Array) => {
    // It closes early on a file over its limit, with the reason in its answer.
    if (!socket.writable || answer) return false;
    if (!socket.write(part)) await Promise.race([once(socket, 'drain'), answered]);
    return true;
  };
  try {
    await send(Buffer.from('zINSTREAM\0'));
    for await (const part of bytes) {
      if (part.length === 0) continue;
      const size = Buffer.alloc(4);
      size.writeUInt32BE(part.length);
      if (!(await send(Buffer.concat([size, part])))) break;
    }
    await send(Buffer.alloc(4));
    await answered;
  } finally {
    socket.destroy();
  }
  const text = answer.replaceAll('\0', '').trim();
  if (text === 'stream: OK') return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(text)?.[1];
  if (found) return { clean: false, found };
  if (!text) throw new Error('ClamAV closed the connection without an answer');
  throw new ScanFailed(`ClamAV: ${text.slice(0, 200)}`);
}
