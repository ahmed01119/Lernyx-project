import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { COVER_HEIGHT_PX, COVER_WIDTH_PX, LOGO_SIZE_PX, PHOTO_SIZE_PX } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Button } from '../../shared/ui/button';

/** The frame on screen (CSS pixels) and the picture it makes, per shape. */
const SHAPES = {
  // The teacher's photo: a circle on a square (M1.4a).
  circle: { w: 240, h: 240, outW: PHOTO_SIZE_PX, outH: PHOTO_SIZE_PX },
  // A book's cover: 3:4 (M1.6a).
  book: { w: 192, h: 256, outW: COVER_WIDTH_PX, outH: COVER_HEIGHT_PX },
  // A teacher platform's logo: a square kept as PNG, so a clear background stays clear (M2.5a).
  logo: { w: 240, h: 240, outW: LOGO_SIZE_PX, outH: LOGO_SIZE_PX },
} as const;
export type CropShape = keyof typeof SHAPES;

/**
 * Crops a picked picture to a square (M1.4a) or a book cover (M1.6a): drag it, or use the arrow keys, to choose what shows,
 * and zoom with the slider. The result is a PHOTO_SIZE_PX square, WebP where the browser can write
 * it, JPEG otherwise.
 */
@Component({
  selector: 'app-photo-cropper',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button],
  template: `
    <div class="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <div
        class="relative flex-none cursor-grab touch-none overflow-hidden bg-row ring-1 ring-line outline-offset-4 select-none active:cursor-grabbing"
        dir="ltr"
        tabindex="0"
        role="img"
        [class.rounded-full]="shape() === 'circle'"
        [class.rounded-row]="shape() !== 'circle'"
        [attr.aria-label]="frameLabel() | transloco"
        [style.width.px]="box().w"
        [style.height.px]="box().h"
        (pointerdown)="grab($event)"
        (pointermove)="drag($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
        (keydown)="nudge($event)"
      >
        @if (url(); as src) {
          <img
            [src]="src"
            alt=""
            draggable="false"
            class="pointer-events-none absolute max-w-none"
            [style.left.px]="x()"
            [style.top.px]="y()"
            [style.width.px]="shown().w"
            [style.height.px]="shown().h"
          />
        }
      </div>
      <div class="flex w-full flex-col gap-3 sm:pt-4">
        <p class="m-0 text-caption text-muted">{{ 'publicPage.photo.cropHint' | transloco }}</p>
        <label class="flex flex-col gap-1.5">
          <span class="text-caption font-medium">{{ 'publicPage.photo.zoom' | transloco }}</span>
          <input
            #zoomBox
            type="range"
            min="1"
            max="3"
            step="0.01"
            class="w-full max-w-60 accent-current"
            [value]="zoom()"
            (input)="setZoom(+zoomBox.value)"
          />
        </label>
        <div class="flex flex-wrap gap-2">
          <button
            appButton
            type="button"
            variant="ink"
            size="sm"
            [loading]="busy()"
            [disabled]="!image()"
            (click)="confirm()"
          >
            {{ 'publicPage.photo.save' | transloco }}
          </button>
          <button appButton type="button" variant="ghost" size="sm" (click)="cancelled.emit()">
            {{ 'common.cancel' | transloco }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class PhotoCropper implements OnInit {
  readonly file = input.required<File>();
  readonly shape = input<CropShape>('circle');
  /** Translation key naming the frame for screen readers. */
  readonly frameLabel = input('publicPage.photo.frame');
  readonly busy = input(false);
  readonly cropped = output<Blob>();
  readonly cancelled = output();
  /** The picture could not be read (a damaged or unsupported file). */
  readonly unreadable = output();

  protected readonly box = computed(() => SHAPES[this.shape()]);
  protected readonly url = signal<string | null>(null);
  protected readonly image = signal<HTMLImageElement | null>(null);
  protected readonly zoom = signal(1);
  protected readonly x = signal(0);
  protected readonly y = signal(0);
  private dragFrom: { px: number; py: number; x: number; y: number } | null = null;
  private readonly destroyRef = inject(DestroyRef);

  /** Scale from the picture's pixels to the frame's. */
  private readonly scale = computed(() => {
    const img = this.image();
    const { w, h } = this.box();
    // The smallest scale that still covers the whole frame, then the zoom.
    return img ? Math.max(w / img.naturalWidth, h / img.naturalHeight) * this.zoom() : 1;
  });
  protected readonly shown = computed(() => {
    const img = this.image();
    const s = this.scale();
    return img ? { w: img.naturalWidth * s, h: img.naturalHeight * s } : { ...this.box() };
  });

  ngOnInit(): void {
    const url = URL.createObjectURL(this.file());
    this.destroyRef.onDestroy(() => URL.revokeObjectURL(url));
    const img = new Image();
    img.onload = () => {
      this.image.set(img);
      this.url.set(url);
      this.place((this.box().w - this.shown().w) / 2, (this.box().h - this.shown().h) / 2);
    };
    img.onerror = () => this.unreadable.emit();
    img.src = url;
  }

  protected setZoom(value: number): void {
    // Keep the point under the frame's centre where it is.
    const { w, h } = this.box();
    const before = this.scale();
    const cx = (w / 2 - this.x()) / before;
    const cy = (h / 2 - this.y()) / before;
    this.zoom.set(value);
    const after = this.scale();
    this.place(w / 2 - cx * after, h / 2 - cy * after);
  }

  protected grab(event: PointerEvent): void {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.dragFrom = { px: event.clientX, py: event.clientY, x: this.x(), y: this.y() };
  }

  protected drag(event: PointerEvent): void {
    if (!this.dragFrom) return;
    this.place(
      this.dragFrom.x + event.clientX - this.dragFrom.px,
      this.dragFrom.y + event.clientY - this.dragFrom.py,
    );
  }

  protected release(event: PointerEvent): void {
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    this.dragFrom = null;
  }

  protected nudge(event: KeyboardEvent): void {
    const step = event.shiftKey ? 24 : 6;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    this.place(this.x() + move[0], this.y() + move[1]);
  }

  protected async confirm(): Promise<void> {
    const img = this.image();
    if (!img) return;
    const s = this.scale();
    const box = this.box();
    const canvas = document.createElement('canvas');
    canvas.width = box.outW;
    canvas.height = box.outH;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      img,
      -this.x() / s,
      -this.y() / s,
      box.w / s,
      box.h / s,
      0,
      0,
      box.outW,
      box.outH,
    );
    if (this.shape() === 'logo') {
      const png = await toBlob(canvas, 'image/png', 1);
      if (png) this.cropped.emit(png);
      return;
    }
    const webp = await toBlob(canvas, 'image/webp', 0.86);
    // Browsers that cannot write WebP hand back PNG instead; JPEG is much smaller for photos.
    const blob = webp?.type === 'image/webp' ? webp : await toBlob(canvas, 'image/jpeg', 0.88);
    if (blob) this.cropped.emit(blob);
  }

  /** Moves the picture, never leaving an empty edge inside the frame. */
  private place(x: number, y: number): void {
    const { w, h } = this.shown();
    const frame = this.box();
    this.x.set(Math.round(Math.min(0, Math.max(frame.w - w, x))));
    this.y.set(Math.round(Math.min(0, Math.max(frame.h - h, y))));
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((done) => canvas.toBlob(done, type, quality));
}
