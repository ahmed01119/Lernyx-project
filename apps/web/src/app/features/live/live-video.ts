import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  input,
  viewChild,
} from '@angular/core';
import type { Track } from 'livekit-client';

/** Shows one picture of the room: a camera or a shared screen. Sound is played by the room. */
@Component({
  selector: 'app-live-video',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `<video
    #video
    class="size-full"
    [class.object-contain]="!fill()"
    [class.object-cover]="fill()"
    [class.-scale-x-100]="mirror()"
    autoplay
    playsinline
    muted
  ></video>`,
})
export class LiveVideo {
  readonly track = input.required<Track>();
  /** Fill the box, cutting the edges; a shared screen shows whole instead. */
  readonly fill = input(false);
  /** One's own camera, as in a mirror. */
  readonly mirror = input(false);

  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');

  constructor() {
    effect((onCleanup) => {
      const track = this.track();
      const element = this.video().nativeElement;
      track.attach(element);
      onCleanup(() => track.detach(element));
    });
  }
}
