// Draws and mixes what a live class sees and hears into one picture and one sound (M7.3).
//
// The teacher often shows another window, so this page sits behind it: there, animation frames and
// timers nearly stop and a canvas stream freezes. A worker keeps the time instead, frames are read
// straight from the tracks, and the drawn picture is written to a track of its own. Chrome and Edge
// have the parts for this; Firefox and Safari do not.

/** Not in TypeScript's own list of browser features yet. */
interface TrackParts {
  MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => {
    readable: ReadableStream<VideoFrame>;
  };
  MediaStreamTrackGenerator: new (init: { kind: 'video' }) => MediaStreamTrack & {
    writable: WritableStream<VideoFrame>;
  };
}
const parts = globalThis as unknown as Partial<TrackParts>;

export const canMix = (): boolean =>
  !!parts.MediaStreamTrackProcessor && !!parts.MediaStreamTrackGenerator;

/** What the class shows and sounds like at this moment. */
export interface ClassSources {
  screen: MediaStreamTrack | null;
  camera: MediaStreamTrack | null;
  sounds: MediaStreamTrack[];
}

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 15;
/** How often the sources are looked at again: a camera turned off, a student let to speak. */
const LOOK_EVERY = 5;

/** The newest picture of one track. */
class Picture {
  frame: VideoFrame | null = null;
  private readonly reader: ReadableStreamDefaultReader<VideoFrame>;

  constructor(readonly track: MediaStreamTrack) {
    this.reader = new parts.MediaStreamTrackProcessor!({ track }).readable.getReader();
    void this.read();
  }

  private async read(): Promise<void> {
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) return;
        this.frame?.close();
        this.frame = value;
      }
    } catch {
      // The track ended; its last picture goes when the source does.
    }
  }

  close(): void {
    void this.reader.cancel().catch(() => undefined);
    this.frame?.close();
    this.frame = null;
  }
}

export class ClassMixer {
  readonly stream: MediaStream;
  private readonly canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  private readonly pen = this.canvas.getContext('2d', { alpha: false })!;
  private readonly picture = new parts.MediaStreamTrackGenerator!({ kind: 'video' });
  private readonly out = this.picture.writable.getWriter();
  private readonly audio = new AudioContext();
  private readonly sum = this.audio.createMediaStreamDestination();
  private readonly sounds = new Map<string, MediaStreamAudioSourceNode>();
  private readonly clock: Worker;
  private readonly clockUrl: string;
  private screen: Picture | null = null;
  private camera: Picture | null = null;
  private ticks = 0;

  constructor(
    private readonly sources: () => ClassSources,
    private readonly onTick: () => void,
  ) {
    this.stream = new MediaStream([this.picture, ...this.sum.stream.getAudioTracks()]);
    void this.audio.resume();
    this.clockUrl = URL.createObjectURL(
      new Blob([`setInterval(() => postMessage(0), ${1000 / FPS})`], { type: 'text/javascript' }),
    );
    this.clock = new Worker(this.clockUrl);
    this.clock.onmessage = () => this.tick();
  }

  close(): void {
    this.clock.terminate();
    URL.revokeObjectURL(this.clockUrl);
    this.screen?.close();
    this.camera?.close();
    this.picture.stop();
    void this.audio.close();
  }

  private tick(): void {
    if (this.ticks++ % LOOK_EVERY === 0) {
      this.look();
      this.onTick();
    }
    // The recorder is behind: this picture is skipped, not queued.
    if ((this.out.desiredSize ?? 0) <= 0) return;
    this.pen.fillStyle = '#111';
    this.pen.fillRect(0, 0, WIDTH, HEIGHT);
    const screen = this.screen?.frame;
    const camera = this.camera?.frame;
    if (screen) this.draw(screen, 0, 0, WIDTH, HEIGHT);
    if (camera && !this.screen) this.draw(camera, 0, 0, WIDTH, HEIGHT);
    else if (camera) this.draw(camera, WIDTH - 256 - 24, HEIGHT - 144 - 24, 256, 144);
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(performance.now() * 1000) });
    this.out.write(frame).catch(() => frame.close());
  }

  /** Fits a picture inside a box, whole and centred. */
  private draw(frame: VideoFrame, x: number, y: number, width: number, height: number): void {
    const scale = Math.min(width / frame.displayWidth, height / frame.displayHeight);
    const [w, h] = [frame.displayWidth * scale, frame.displayHeight * scale];
    this.pen.drawImage(frame, x + (width - w) / 2, y + (height - h) / 2, w, h);
  }

  private look(): void {
    const now = this.sources();
    this.screen = this.follow(this.screen, now.screen);
    this.camera = this.follow(this.camera, now.camera);
    const heard = new Set(now.sounds.map((t) => t.id));
    for (const [id, node] of this.sounds) {
      if (heard.has(id)) continue;
      node.disconnect();
      this.sounds.delete(id);
    }
    for (const track of now.sounds) {
      if (this.sounds.has(track.id) || track.readyState !== 'live') continue;
      const node = this.audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(this.sum);
      this.sounds.set(track.id, node);
    }
  }

  private follow(known: Picture | null, track: MediaStreamTrack | null): Picture | null {
    const live = track?.readyState === 'live' ? track : null;
    if (known?.track === live) return known;
    known?.close();
    return live && new Picture(live);
  }
}
