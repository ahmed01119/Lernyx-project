import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import { ScanFailed, scanWithClamAv } from './clamav.js';

/** Speaks as ClamAV's daemon does; `answer` sees the bytes it was sent. */
function daemon(answer: (bytes: Buffer) => string, limit = Infinity): Promise<Server> {
  const talk = (socket: Socket) => {
    let sent = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('data', (part: Buffer) => {
      sent = Buffer.concat([sent, part]);
      const command = Buffer.from('zINSTREAM\0');
      if (!sent.subarray(0, command.length).equals(command)) return;
      const pieces: Buffer[] = [];
      for (let at = command.length; at + 4 <= sent.length;) {
        const size = sent.readUInt32BE(at);
        if (size === 0) return void socket.end(`${answer(Buffer.concat(pieces))}\0`);
        if (at > limit) return void socket.end('INSTREAM size limit exceeded. ERROR\0');
        if (at + 4 + size > sent.length) return;
        pieces.push(sent.subarray(at + 4, at + 4 + size));
        at += 4 + size;
      }
    });
  };
  return new Promise((done) => {
    const server = createServer(talk).listen(0, '127.0.0.1', () => done(server));
  });
}
async function* inPieces(...parts: string[]) {
  for (const part of parts) yield await Promise.resolve(Buffer.from(part));
}

describe('asking ClamAV about a file', () => {
  let server: Server | undefined;
  const at = () => ({ host: '127.0.0.1', port: (server!.address() as AddressInfo).port });
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  it('sends every byte, and says what was found', async () => {
    server = await daemon((bytes) =>
      bytes.toString() === 'bad file' ? 'stream: Win.Test-1 FOUND' : 'stream: OK',
    );
    expect(await scanWithClamAv(at(), inPieces('bad', '', ' file'))).toEqual({
      clean: false,
      found: 'Win.Test-1',
    });
    expect(await scanWithClamAv(at(), inPieces('good file'))).toEqual({ clean: true });
  });

  it('never takes a file it could not scan for a clean one', async () => {
    server = await daemon(() => 'stream: Something broke ERROR', 5_000_000);
    await expect(scanWithClamAv(at(), inPieces('x'))).rejects.toThrow(ScanFailed);
    const big = Array.from({ length: 40 }, () => 'x'.repeat(1024 * 1024));
    await expect(scanWithClamAv(at(), inPieces(...big))).rejects.toThrow();
  });

  it('fails when it is down or hangs up', async () => {
    server = await daemon(() => '');
    await expect(scanWithClamAv(at(), inPieces('x'))).rejects.toThrow('without an answer');
    const port = at().port;
    await new Promise((done) => server!.close(done));
    server = undefined;
    const down = scanWithClamAv({ host: '127.0.0.1', port }, inPieces('x'));
    await expect(down).rejects.toThrow(/ECONNREFUSED/);
  });
});
