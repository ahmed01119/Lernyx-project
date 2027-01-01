import type Hls from 'hls.js/light';

/** Where a video plays from: our own file, and its copy in several qualities if there is one. */
export interface VideoAddress {
  url: string;
  streamUrl: string | null;
}

/** A copy that has not opened by now will not; our own file is there. */
const OPEN_MS = 15_000;
const HLS_TYPE = 'application/vnd.apple.mpegurl';

/**
 * Puts a video on a `<video>` element (M12.3c). Its copy in several qualities first, which follows
 * the connection and the size on the screen; if that does not open, our own file. An iPhone plays
 * such a copy by itself, and other browsers through hls.js, which is loaded only then.
 */
export class VideoSource {
  private hls: Hls | undefined;
  private video: HTMLVideoElement | undefined;
  /** Our own file, while the copy has not opened and the browser plays it by itself. */
  private instead: string | undefined;
  private turn = 0;

  /** `onError`: it stopped, and what the element says of errors will not tell. */
  constructor(private readonly onError: () => void) {}

  /** Resolves when the video can be played and moved in. */
  async open(video: HTMLVideoElement, { url, streamUrl }: VideoAddress): Promise<void> {
    this.close();
    const turn = this.turn;
    this.video = video;
    if (!streamUrl) {
      video.src = url;
      return;
    }
    try {
      const { default: Hls } = await loadHls();
      if (turn !== this.turn) return;
      if (Hls.isSupported()) {
        await this.openWith(Hls, video, streamUrl);
        return;
      }
      if (video.canPlayType(HLS_TYPE)) {
        this.instead = url;
        video.addEventListener('loadedmetadata', () => (this.instead = undefined), { once: true });
        video.src = streamUrl;
        return;
      }
    } catch {
      if (turn !== this.turn) return;
      this.hls?.destroy();
      this.hls = undefined;
    }
    video.src = url;
  }

  /** Called on the element's error. True: our own file plays now instead. */
  recover(): boolean {
    const url = this.instead;
    const video = this.video;
    if (!url || !video) return false;
    this.instead = undefined;
    const at = video.currentTime;
    video.src = url;
    video.currentTime = at;
    void video.play().catch(() => undefined);
    return true;
  }

  close(): void {
    this.turn++;
    this.instead = undefined;
    this.hls?.destroy();
    this.hls = undefined;
  }

  private openWith(Player: typeof Hls, video: HTMLVideoElement, address: string): Promise<void> {
    // Nothing larger than the frame it is shown in: most students pay for each megabyte.
    const hls = new Player({ capLevelToPlayerSize: true, maxBufferLength: 30 });
    this.hls = hls;
    return new Promise((done, fail) => {
      let opened = false;
      const late = setTimeout(() => fail(new Error('The video did not open')), OPEN_MS);
      video.addEventListener(
        'loadedmetadata',
        () => {
          opened = true;
          clearTimeout(late);
          done();
        },
        { once: true },
      );
      hls.on(Player.Events.ERROR, (_event, error) => {
        if (!error.fatal) return;
        clearTimeout(late);
        if (opened) this.onError();
        else fail(new Error(error.details));
      });
      hls.loadSource(address);
      hls.attachMedia(video);
    });
  }
}

/** Replaced in tests. */
let loadHls = () => import('hls.js/light');
export function useHls(load: typeof loadHls): void {
  loadHls = load;
}
