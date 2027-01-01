import { DestroyRef, Directive, effect, ElementRef, inject, input } from '@angular/core';
import { type VideoAddress, VideoSource } from './video-source';

/** `<video controls [appPlayVideo]="address">`: a video with the browser's own controls. */
@Directive({
  selector: 'video[appPlayVideo]',
  host: { '(error)': 'source.recover()' },
})
export class PlayVideo {
  readonly appPlayVideo = input.required<VideoAddress>();
  protected readonly source = new VideoSource(() => undefined);

  constructor() {
    const video = inject<ElementRef<HTMLVideoElement>>(ElementRef).nativeElement;
    effect(() => void this.source.open(video, this.appPlayVideo()));
    inject(DestroyRef).onDestroy(() => this.source.close());
  }
}
