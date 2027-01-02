import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  afterNextRender,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/** A card is read again only after this long out of sight. */
const SAME_CARD_MS = 2500;
/** Frames looked at per second: enough for a card held still, light on a laptop. */
const EVERY_MS = 200;
/** What a card's QR holds (M5.6a): its code, or a typed number. */
const CARD = /^[0-9A-Z]{1,20}$/;

/**
 * Reads students' cards with a camera (M5.6b): the back camera of a phone or tablet, or a
 * laptop's. Decoded in the browser with jsQR; nothing leaves the device but the code read.
 */
@Component({
  selector: 'app-qr-scanner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <div class="relative overflow-hidden rounded-card bg-ink" data-qr-scanner>
      <video #video class="block aspect-video w-full object-cover" playsinline muted></video>
      @if (problem(); as p) {
        <p
          class="absolute inset-0 m-0 flex items-center justify-center p-6 text-center text-body text-on-ink"
          data-scanner-problem
        >
          {{ p | transloco }}
        </p>
      } @else {
        <span
          class="pointer-events-none absolute inset-[18%] rounded-card border-2 border-dashed border-white/70"
          aria-hidden="true"
        ></span>
      }
    </div>
    <p class="m-0 mt-2 text-caption text-muted">{{ 'scanner.hint' | transloco }}</p>
  `,
})
export class QrScanner {
  readonly scanned = output<string>();

  protected readonly problem = signal<string | null>(null);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private stream: MediaStream | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last = { code: '', at: 0 };
  private stopped = false;

  constructor() {
    afterNextRender(() => void this.start());
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  private async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.problem.set('scanner.unavailable');
      return;
    }
    try {
      const [{ default: jsQR }, stream] = await Promise.all([
        import('jsqr'),
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 } },
          audio: false,
        }),
      ]);
      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const video = this.video().nativeElement;
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const look = () => {
        if (this.stopped || !context) return;
        if (video.videoWidth) {
          // A smaller copy of the frame reads as well and costs far less.
          const scale = Math.min(1, 640 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(frame.data, frame.width, frame.height, {
            inversionAttempts: 'dontInvert',
          });
          const code = found?.data.trim().toUpperCase();
          if (code && CARD.test(code)) this.read(code);
        }
        this.timer = setTimeout(look, EVERY_MS);
      };
      look();
    } catch (e) {
      const name = (e as { name?: string }).name;
      this.problem.set(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'scanner.denied'
          : 'scanner.unavailable',
      );
    }
  }

  private read(code: string): void {
    const now = Date.now();
    const same = code === this.last.code && now - this.last.at < SAME_CARD_MS;
    // A card still held in front counts as seen now: it is read again only once taken away.
    this.last = { code, at: now };
    if (!same) this.scanned.emit(code);
  }

  private stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
  }
}
