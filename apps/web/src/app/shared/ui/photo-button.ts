import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { NATIVE_APP } from '../../core/native/native-app';
import { Icon } from './icon';

/** Enough to read handwriting on a whole page, and far below what a phone's camera makes. */
const LONGEST = 2400;

/**
 * Takes a picture with the phone's camera (M11.4). Only in the Android app: there the file field
 * opens the phone's files alone, while browsers and iPhones offer the camera beside them.
 */
@Component({
  selector: 'app-photo-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  host: { class: 'contents' },
  template: `
    @if (here) {
      <label
        class="flex cursor-pointer items-center justify-center gap-1.5 text-muted hover:text-fg"
        [class]="
          round()
            ? 'size-11 flex-none rounded-full hover:bg-row'
            : 'h-9 rounded-full px-3 text-caption font-medium hover:bg-row'
        "
        [class.pointer-events-none]="disabled() || working()"
        [class.opacity-50]="disabled() || working()"
      >
        <app-icon name="camera" [size]="round() ? 20 : 16" />
        <span [class.sr-only]="round()">{{ 'app.takePhoto' | transloco }}</span>
        <input
          type="file"
          class="sr-only"
          accept="image/*"
          capture="environment"
          [disabled]="disabled() || working()"
          (change)="taken($any($event.target))"
          (cancel)="cancelled()"
        />
      </label>
    }
  `,
})
export class PhotoButton {
  readonly disabled = input(false);
  /** The icon alone, in a circle. */
  readonly round = input(false, { transform: booleanAttribute });
  readonly photo = output<File>();
  /** The camera was refused: the key of what to tell the student. */
  readonly refused = output<string>();

  private readonly native = inject(NATIVE_APP);
  protected readonly here = this.native?.platform === 'ANDROID';
  protected readonly working = signal(false);

  /** Android answers a refusal like someone who went back: with nothing. */
  protected async cancelled(): Promise<void> {
    if (!(await this.native?.cameraAllowed())) this.refused.emit('app.cameraBlocked');
  }

  protected async taken(field: HTMLInputElement): Promise<void> {
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    this.working.set(true);
    try {
      this.photo.emit(await smaller(file));
    } finally {
      this.working.set(false);
    }
  }
}

/** Within `LONGEST`, upright, as JPEG: quicker to send, and within every size limit. */
async function smaller(file: File): Promise<File> {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    // As it came: the page checks its kind and size as for any other file.
    return file;
  }
}
