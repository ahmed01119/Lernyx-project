import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  HEARTBEAT_SECONDS,
  type HeartbeatResult,
  type LearnVideo,
  type PlayTicket,
  WATERMARK_MOVE_SECONDS,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDurationPipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { Icon } from '../../shared/ui/icon';
import { VideoSource } from '../../shared/video/video-source';
import { LearnApi } from './learn.api';
import { WatchTracker } from './watch-tracker';

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const SKIP_SECONDS = 10;
/** Places the watermark moves between (percent of the frame), clear of the controls. */
const MARK_PLACES = [
  { top: 8, left: 6 },
  { top: 8, left: 94 },
  { top: 40, left: 50 },
  { top: 66, left: 8 },
  { top: 66, left: 92 },
  { top: 24, left: 30 },
  { top: 52, left: 70 },
];

/**
 * The lesson video player (M1.5a). Its own controls (no download menu), speeds up to 2×, and
 * keyboard keys: space or K plays/pauses, arrows skip 10 seconds, M mutes, F fills the screen.
 * It reports what actually played every 15 seconds, on pause and when the page goes away.
 */
@Component({
  selector: 'app-video-player',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDurationPipe, Icon],
  host: {
    class: 'block',
    '(document:fullscreenchange)': 'onFullscreen()',
    '(document:keydown.escape)': 'filled.set(false)',
  },
  template: `
    <div
      #frame
      dir="ltr"
      tabindex="0"
      class="group overflow-hidden bg-black outline-none focus-visible:ring-2 focus-visible:ring-accent"
      [class]="filled() ? 'fixed inset-0 z-[70]' : 'relative rounded-card'"
      [attr.data-fills]="filled() || null"
      [attr.aria-label]="video().fileName"
      (keydown)="key($event)"
      (contextmenu)="$event.preventDefault()"
    >
      <video
        #player
        [class]="filled() || isFull() ? 'size-full object-contain' : 'aspect-video w-full'"
        [attr.poster]="poster"
        playsinline
        disablepictureinpicture
        preload="metadata"
        (click)="toggle()"
        (play)="playing.set(true)"
        (pause)="onPause()"
        (ended)="onPause()"
        (timeupdate)="onTime()"
        (seeking)="tracker.close()"
        (waiting)="buffering.set(true)"
        (playing)="buffering.set(false)"
        (volumechange)="onVolume()"
        (error)="onError()"
      ></video>

      @if (!started()) {
        <!-- Before the first play: one big button. -->
        <button
          type="button"
          class="absolute inset-0 flex cursor-pointer items-center justify-center border-0 bg-black/40 text-white"
          [attr.aria-label]="'learn.play' | transloco"
          (click)="start()"
        >
          <span
            class="flex size-16 items-center justify-center rounded-full bg-white/90 text-black shadow-card transition-transform group-hover:scale-105"
          >
            @if (opening()) {
              <span
                class="size-6 animate-[lx-spin_700ms_linear_infinite] rounded-full border-2 border-current border-e-transparent"
              ></span>
            } @else {
              <app-icon name="play" [size]="28" class="translate-x-0.5" />
            }
          </span>
        </button>
      }

      @if (resumeAt(); as at) {
        <!-- Continue from where it stopped, or start over. -->
        <div
          class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-4 text-center text-white"
          [attr.dir]="dir()"
        >
          <p class="m-0 text-body">{{ 'learn.resumeQuestion' | transloco }}</p>
          <div class="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-full border-0 bg-white px-4 py-2 text-caption font-medium text-black"
              (click)="resume(at)"
            >
              <span class="num">{{
                'learn.resumeFrom' | transloco: { time: (at | lxDuration) }
              }}</span>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-full border border-white/50 bg-transparent px-4 py-2 text-caption font-medium text-white"
              (click)="resume(0)"
            >
              {{ 'learn.fromStart' | transloco }}
            </button>
          </div>
        </div>
      }

      @if (takenOver()) {
        <!-- The account plays on another device and the teacher allows one at a time (SEC1). -->
        <div
          role="alert"
          class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/95 p-4 text-center text-white"
          [attr.dir]="dir()"
        >
          <p class="m-0 text-body font-medium">{{ 'learn.takenOver' | transloco }}</p>
          <p class="m-0 max-w-md text-caption text-white/75">
            {{ 'learn.takenOverHint' | transloco }}
          </p>
          <button
            type="button"
            class="cursor-pointer rounded-full border-0 bg-white px-4 py-2 text-caption font-medium text-black"
            (click)="takeBack()"
          >
            {{ 'learn.continueHere' | transloco }}
          </button>
        </div>
      }

      @if (errorKey(); as e) {
        <div
          class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center text-white"
          [attr.dir]="dir()"
        >
          <p class="m-0 text-body">{{ e | transloco }}</p>
          <button
            type="button"
            class="cursor-pointer rounded-full border-0 bg-white px-4 py-2 text-caption font-medium text-black"
            (click)="reload()"
          >
            {{ 'common.retry' | transloco }}
          </button>
        </div>
      }

      @if (ticket()?.watermark; as mark) {
        <!-- The viewer's name over the video (D10), moving now and then; inside the frame, so it
             stays in full screen. -->
        <span
          dir="auto"
          aria-hidden="true"
          class="pointer-events-none absolute z-10 rounded px-2 py-1 text-caption font-medium whitespace-nowrap text-white/45 transition-[top,left] duration-700 select-none [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]"
          [style.top.%]="markAt().top"
          [style.left.%]="markAt().left"
          [style.translate]="'-' + markAt().left + '% 0'"
          >{{ mark }}</span
        >
      }

      @if (buffering() && playing()) {
        <span
          class="pointer-events-none absolute top-1/2 left-1/2 size-10 -translate-1/2 animate-[lx-spin_700ms_linear_infinite] rounded-full border-2 border-white border-e-transparent"
        ></span>
      }

      @if (started()) {
        <!-- Controls: always shown while paused; on hover or focus while playing. -->
        <div
          class="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-black/80 to-transparent px-3 pt-8 pb-2 text-white transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100"
          [class.opacity-0]="playing() && !showControls()"
        >
          <input
            type="range"
            class="lx-seek w-full"
            min="0"
            [max]="duration()"
            step="0.1"
            [value]="time()"
            [attr.aria-label]="'learn.seek' | transloco"
            [attr.aria-valuetext]="(floor(time()) | lxDuration) + ' / ' + (duration() | lxDuration)"
            [style.--lx-fill.%]="duration() ? (time() / duration()) * 100 : 0"
            (input)="seek($any($event.target).valueAsNumber)"
          />
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="lx-player-btn"
              [attr.aria-label]="(playing() ? 'learn.pause' : 'learn.play') | transloco"
              (click)="toggle()"
            >
              <app-icon [name]="playing() ? 'pause' : 'play'" [size]="20" />
            </button>
            <button
              type="button"
              class="lx-player-btn"
              [attr.aria-label]="'learn.back10' | transloco"
              (click)="skip(-skipSeconds)"
            >
              <app-icon name="rewind" [size]="18" />
            </button>
            <button
              type="button"
              class="lx-player-btn"
              [attr.aria-label]="(muted() ? 'learn.unmute' : 'learn.mute') | transloco"
              (click)="toggleMute()"
            >
              <app-icon [name]="muted() ? 'volume-off' : 'volume'" [size]="18" />
            </button>
            <input
              type="range"
              class="lx-seek hidden w-20 sm:block"
              min="0"
              max="1"
              step="0.05"
              [value]="muted() ? 0 : volume()"
              [style.--lx-fill.%]="(muted() ? 0 : volume()) * 100"
              [attr.aria-label]="'learn.volume' | transloco"
              (input)="setVolume($any($event.target).valueAsNumber)"
            />
            <span class="num ms-2 text-tag whitespace-nowrap">
              {{ floor(time()) | lxDuration }} / {{ duration() | lxDuration }}
            </span>
            <span class="flex-1"></span>
            <select
              class="lx-player-btn cursor-pointer appearance-none bg-transparent px-2 text-tag font-medium"
              [attr.aria-label]="'learn.speed' | transloco"
              (change)="setRate(+$any($event.target).value)"
            >
              @for (s of speeds; track s) {
                <option [value]="s" [selected]="s === rate()" class="text-black">{{ s }}×</option>
              }
            </select>
            <button
              type="button"
              class="lx-player-btn"
              [attr.aria-label]="'learn.fullscreen' | transloco"
              (click)="fullscreen()"
            >
              <app-icon name="expand" [size]="18" />
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class VideoPlayer {
  private readonly api = inject(LearnApi);

  readonly slug = input.required<string>();
  readonly video = input.required<LearnVideo>();
  /** The page's writing direction, for the messages over the video. */
  readonly dir = input<'rtl' | 'ltr'>('rtl');
  /** What the server counted after each report. */
  readonly counted = output<HeartbeatResult>();

  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  private readonly player = viewChild.required<ElementRef<HTMLVideoElement>>('player');

  protected readonly speeds = SPEEDS;
  protected readonly skipSeconds = SKIP_SECONDS;
  protected readonly tracker = new WatchTracker();

  protected readonly ticket = signal<PlayTicket | null>(null);
  protected readonly started = signal(false);
  protected readonly opening = signal(false);
  protected readonly playing = signal(false);
  protected readonly buffering = signal(false);
  protected readonly resumeAt = signal(0);
  protected readonly errorKey = signal<string | null>(null);
  /** Stopped: another video of this account plays elsewhere. */
  protected readonly takenOver = signal(false);
  protected readonly time = signal(0);
  protected readonly duration = signal(0);
  protected readonly rate = signal(1);
  protected readonly volume = signal(1);
  protected readonly muted = signal(false);
  protected readonly showControls = signal(false);
  protected readonly isFull = signal(false);
  /** Over the whole page, where the phone has no full screen of its own to give (iPhone). */
  protected readonly filled = signal(false);
  /** Android's app draws a grey play sign of its own on a video without a picture. */
  protected readonly poster = inject(NATIVE_APP)
    ? 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    : null;
  protected readonly markAt = signal(MARK_PLACES[0]);

  private readonly source = new VideoSource(() => this.onError());
  private timer: ReturnType<typeof setInterval> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private markTimer: ReturnType<typeof setInterval> | undefined;
  private sending = false;

  constructor() {
    const leave = () => void this.report(true);
    window.addEventListener('pagehide', leave);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pagehide', leave);
      clearInterval(this.timer);
      clearTimeout(this.hideTimer);
      clearInterval(this.markTimer);
      void this.report(true);
      this.source.close();
    });
  }

  protected floor(n: number): number {
    return Math.floor(n);
  }

  /** First play: asks for an address and a watch session, then offers to continue. */
  protected async start(): Promise<void> {
    if (this.opening()) return;
    this.opening.set(true);
    this.errorKey.set(null);
    try {
      const ticket = await this.api.play(this.slug(), this.video().id);
      this.ticket.set(ticket);
      // Set here, not bound in the template, so play() below already has the file.
      await this.source.open(this.player().nativeElement, ticket);
      this.duration.set(ticket.durationSeconds || this.video().durationSeconds);
      this.started.set(true);
      this.timer = setInterval(() => void this.report(), HEARTBEAT_SECONDS * 1000);
      if (ticket.watermark) {
        this.markAt.set(MARK_PLACES[Math.floor(Math.random() * MARK_PLACES.length)]);
        clearInterval(this.markTimer);
        this.markTimer = setInterval(() => this.moveMark(), WATERMARK_MOVE_SECONDS * 1000);
      }
      if (ticket.resumeAt > 0) this.resumeAt.set(ticket.resumeAt);
      else void this.resume(0);
    } catch (e) {
      this.errorKey.set(toApiError(e).messageKey);
    } finally {
      this.opening.set(false);
    }
  }

  protected async resume(at: number): Promise<void> {
    this.resumeAt.set(0);
    const video = this.player().nativeElement;
    video.currentTime = at;
    video.playbackRate = this.rate();
    this.frame().nativeElement.focus({ preventScroll: true });
    await video.play().catch(() => undefined);
  }

  /** After an error (the address expired, the network dropped): a new address, same place. */
  protected async reload(): Promise<void> {
    const at = this.player().nativeElement.currentTime || this.time();
    clearInterval(this.timer);
    this.started.set(false);
    await this.start();
    if (this.ticket()) await this.resume(at);
  }

  /** "Continue here": a new session makes this device the one that plays. */
  protected async takeBack(): Promise<void> {
    this.takenOver.set(false);
    await this.reload();
  }

  protected toggle(): void {
    if (this.takenOver()) return;
    if (!this.started()) {
      void this.start();
      return;
    }
    const video = this.player().nativeElement;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }

  protected onPause(): void {
    this.playing.set(false);
    this.tracker.close();
    void this.report();
  }

  protected onTime(): void {
    const video = this.player().nativeElement;
    this.time.set(video.currentTime);
    if (video.duration && Number.isFinite(video.duration))
      this.duration.set(Math.round(video.duration));
    this.tracker.tick(video.currentTime, !video.paused && !video.seeking);
  }

  protected onVolume(): void {
    const video = this.player().nativeElement;
    this.volume.set(video.volume);
    this.muted.set(video.muted);
  }

  protected onError(): void {
    if (!this.ticket() || this.source.recover()) return;
    this.playing.set(false);
    this.errorKey.set('learn.videoError');
  }

  protected seek(to: number): void {
    this.tracker.close();
    this.player().nativeElement.currentTime = to;
    this.time.set(to);
  }

  protected skip(by: number): void {
    const video = this.player().nativeElement;
    this.seek(Math.min(Math.max(0, video.currentTime + by), this.duration()));
  }

  protected setRate(rate: number): void {
    this.rate.set(rate);
    this.player().nativeElement.playbackRate = rate;
  }

  protected setVolume(volume: number): void {
    const video = this.player().nativeElement;
    video.volume = volume;
    video.muted = volume === 0;
  }

  protected toggleMute(): void {
    const video = this.player().nativeElement;
    video.muted = !video.muted;
  }

  protected fullscreen(): void {
    if (this.filled()) this.filled.set(false);
    else if (document.fullscreenElement) void document.exitFullscreen();
    // The video's own full screen on an iPhone would leave the watermark behind.
    else if (!document.fullscreenEnabled) this.filled.set(true);
    else
      void this.frame()
        .nativeElement.requestFullscreen()
        .catch(() => undefined);
  }

  protected onFullscreen(): void {
    this.isFull.set(document.fullscreenElement === this.frame().nativeElement);
  }

  protected key(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).tagName === 'SELECT') return;
    const actions: Record<string, () => void> = {
      ' ': () => this.toggle(),
      k: () => this.toggle(),
      ArrowRight: () => this.skip(SKIP_SECONDS),
      ArrowLeft: () => this.skip(-SKIP_SECONDS),
      m: () => this.toggleMute(),
      f: () => this.fullscreen(),
    };
    const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action || !this.started() || this.takenOver()) return;
    // Sliders keep their own arrow keys.
    if (event.key.startsWith('Arrow') && (event.target as HTMLElement).tagName === 'INPUT') return;
    event.preventDefault();
    action();
    this.flashControls();
  }

  /** Another place, never the same one twice in a row. */
  private moveMark(): void {
    const others = MARK_PLACES.filter((p) => p !== this.markAt());
    this.markAt.set(others[Math.floor(Math.random() * others.length)]);
  }

  private flashControls(): void {
    this.showControls.set(true);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.showControls.set(false), 2500);
  }

  private stopHere(): void {
    this.takenOver.set(true);
    this.player().nativeElement.pause();
  }

  /** Sends what played since the last report. */
  private async report(leaving = false): Promise<void> {
    const ticket = this.ticket();
    if (!ticket) return;
    // One report at a time; what played meanwhile goes with the next one.
    if (this.sending && !leaving) return;
    const body = { positionSeconds: Math.floor(this.time()), ranges: this.tracker.take() };
    if (leaving) {
      this.api.heartbeatOnLeave(this.slug(), ticket.sessionId, body);
      return;
    }
    this.sending = true;
    try {
      const result = await this.api.heartbeat(this.slug(), ticket.sessionId, body);
      this.counted.emit(result);
      // A late answer about a session this player already replaced says nothing.
      if (result.takenOver && ticket === this.ticket() && this.playing()) this.stopHere();
    } catch {
      // A lost report is only a few seconds of progress; the next one carries on.
    } finally {
      this.sending = false;
    }
  }
}
