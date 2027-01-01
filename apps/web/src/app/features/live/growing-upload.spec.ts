import { GrowingUpload, type UploadPipe } from './growing-upload';

/** A storage that keeps what it gets, and may fail before or after keeping it. */
class Storage implements UploadPipe {
  text = '';
  fail: ('before' | 'after' | 'final' | null)[] = [];
  async send(offset: number, chunk: Blob): Promise<number> {
    const how = this.fail.shift();
    if (how === 'before') throw new Error('offline');
    if (how === 'final') throw new Error('full');
    if (offset !== this.text.length) throw new Error('wrong place');
    this.text += await chunk.text();
    if (how === 'after') throw new Error('no answer');
    return this.text.length;
  }
  received(): Promise<number> {
    return Promise.resolve(this.text.length);
  }
  isFinal(error: unknown): boolean {
    return (error as Error).message === 'full';
  }
}

describe('GrowingUpload', () => {
  const upload = (storage: Storage) => new GrowingUpload(storage, 4, () => Promise.resolve());
  const part = (text: string) => new Blob([text]);

  it('sends parts in order as they come, until closed', async () => {
    const storage = new Storage();
    const u = upload(storage);
    u.add(part('hello '));
    await new Promise((r) => setTimeout(r, 5));
    u.add(part('world'));
    u.close();
    await u.done;
    expect(storage.text).toBe('hello world');
    expect(u.sent).toBe(11);
  });

  it('goes on from what the storage holds after a dropped connection', async () => {
    const storage = new Storage();
    storage.fail = ['before', 'after', null, 'after', 'before'];
    const u = upload(storage);
    u.add(part('one two three four'));
    u.close();
    await u.done;
    expect(storage.text).toBe('one two three four');
  });

  it('stops when the storage takes no more', async () => {
    const storage = new Storage();
    storage.fail = [null, 'final'];
    const u = upload(storage);
    u.add(part('one two'));
    await expect(u.done).rejects.toThrow('full');
    expect(u.sent).toBe(4);
  });
});
