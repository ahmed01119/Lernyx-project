import { useHls, VideoSource } from './video-source';

const address = { url: '/ours', streamUrl: 'https://videos.example/list.m3u8' };
type Listener = (event: string, error: { fatal: boolean; details: string }) => void;

/** Stands in for hls.js: `open` and `fail` say what the service did. */
class FakeHls {
  static supported = true;
  static last: FakeHls;
  static Events = { ERROR: 'error' };
  static isSupported = () => FakeHls.supported;
  destroyed = false;
  private listener: Listener | undefined;
  private video: HTMLVideoElement | undefined;
  constructor() {
    FakeHls.last = this;
  }
  on(_event: string, listener: Listener) {
    this.listener = listener;
  }
  loadSource() {
    return undefined;
  }
  attachMedia(video: HTMLVideoElement) {
    this.video = video;
  }
  destroy() {
    this.destroyed = true;
  }
  open() {
    this.video?.dispatchEvent(new Event('loadedmetadata'));
  }
  fail(fatal = true) {
    this.listener?.('error', { fatal, details: 'x' });
  }
}

const settle = () => new Promise((done) => setTimeout(done));

describe('VideoSource', () => {
  let video: HTMLVideoElement;
  let source: VideoSource;
  const onError = vi.fn();
  const src = () => video.getAttribute('src');

  beforeEach(() => {
    onError.mockReset();
    FakeHls.supported = true;
    useHls(() => Promise.resolve({ default: FakeHls }) as never);
    video = document.createElement('video');
    video.play = () => Promise.resolve();
    source = new VideoSource(onError);
  });
  afterAll(() => useHls(() => import('hls.js/light')));

  it('plays our own file when there is no copy', async () => {
    await source.open(video, { ...address, streamUrl: null });
    expect(src()).toBe('/ours');
  });

  it('plays the copy, and tells when it stops half way', async () => {
    const opening = source.open(video, address);
    await settle();
    FakeHls.last.open();
    await opening;
    expect(src()).toBeNull();
    FakeHls.last.fail(false);
    expect(onError).not.toHaveBeenCalled();
    FakeHls.last.fail();
    expect(onError).toHaveBeenCalledOnce();
    source.close();
    expect(FakeHls.last.destroyed).toBe(true);
  });

  it('plays our own file when the copy does not open, or the player does not load', async () => {
    const opening = source.open(video, address);
    await settle();
    FakeHls.last.fail();
    await opening;
    expect(src()).toBe('/ours');
    expect(FakeHls.last.destroyed).toBe(true);
    expect(onError).not.toHaveBeenCalled();

    video.removeAttribute('src');
    useHls(() => Promise.reject(new Error('offline')));
    await source.open(video, address);
    expect(src()).toBe('/ours');
  });

  it('gives an iPhone the copy itself, and our own file if that does not open', async () => {
    FakeHls.supported = false;
    video.canPlayType = () => 'maybe';
    await source.open(video, address);
    expect(src()).toBe(address.streamUrl);
    expect(source.recover()).toBe(true);
    expect(src()).toBe('/ours');
    expect(source.recover()).toBe(false);

    // Once it has opened, an error is an error.
    await source.open(video, address);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(source.recover()).toBe(false);
  });

  it('forgets a video that was closed while it opened', async () => {
    const opening = source.open(video, address);
    source.close();
    await opening;
    expect(src()).toBeNull();
  });
});
