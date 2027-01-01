import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LIVE_HOST_ROLE, type LiveTicket } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import type { Participant, Room, Track } from 'livekit-client';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { LiveRecorder } from './live-recorder';
import { isStudent, type LivePerson, orderPeople } from './live-people';
import { LiveVideo } from './live-video';

/** Why the room closed for this person. */
export type LiveLeft = 'left' | 'ended' | 'elsewhere' | 'lost';

/** Names shown at once in the list; raised hands and speakers come first. */
const LISTED = 100;

/**
 * The meeting room of a live class (M7.1, D108). The teacher shows their camera, microphone and
 * screen, and lets students speak; a student watches, raises a hand, and opens their microphone
 * once let. Everything a person may do is decided by the server; this only shows it. The meeting
 * library is loaded on joining, not with the page.
 */
@Component({
  selector: 'app-live-room',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxNumberPipe, Button, Icon, LiveVideo],
  host: { class: 'block' },
  template: `
    <div class="grid gap-4" [class]="host() ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]' : ''">
      <section
        #stage
        class="flex min-w-0 flex-col overflow-hidden rounded-card bg-card shadow-card"
        [attr.aria-label]="'live.room.stage' | transloco"
      >
        <div class="relative flex min-h-0 flex-1 items-center justify-center bg-black text-white">
          <div class="aspect-video max-h-[75vh] w-full">
            @if (main(); as t) {
              <app-live-video
                class="size-full"
                [track]="t"
                [mirror]="host() && !screen() && ownCamera()"
              />
            } @else {
              <div
                class="flex size-full flex-col items-center justify-center gap-3 p-6 text-center"
              >
                <span class="flex size-16 items-center justify-center rounded-full bg-white/10">
                  <app-icon [name]="teacher() ? 'user' : 'clock'" [size]="28" />
                </span>
                @if (state() === 'connecting') {
                  <span role="status">{{ 'live.room.connecting' | transloco }}</span>
                } @else if (teacher(); as p) {
                  <span class="font-medium"
                    ><bdi>{{ p.name }}</bdi></span
                  >
                  <span class="text-caption text-white/70">{{
                    'live.room.noPicture' | transloco
                  }}</span>
                } @else {
                  <span>{{ 'live.room.waitTeacher' | transloco }}</span>
                }
              </div>
            }
          </div>
          @if (screen() && camera(); as c) {
            <app-live-video
              class="absolute end-3 bottom-3 aspect-video w-1/5 min-w-24 overflow-hidden rounded-row shadow-card"
              [track]="c"
              [fill]="true"
              [mirror]="host() && ownCamera()"
            />
          }
          <div class="absolute start-3 top-3 flex flex-wrap items-center gap-2 text-tag">
            <span
              class="num flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 font-medium"
            >
              <app-icon name="users" [size]="13" />{{
                people().length | lxCount: 'live.room.count'
              }}
            </span>
            @if (recorded()) {
              <span
                class="num flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 font-medium"
              >
                <span class="size-2 rounded-full bg-accent" aria-hidden="true"></span>
                {{ 'live.recording.on' | transloco }}
                @if (host() && recorder.state() === 'on') {
                  <bdi>{{ clock() }}</bdi>
                }
              </span>
            }
            @if (talking().length) {
              <span class="flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1">
                <app-icon name="mic" [size]="13" /><bdi>{{ talking().join('، ') }}</bdi>
              </span>
            }
          </div>
          @if (state() === 'reconnecting') {
            <p
              class="absolute inset-x-3 bottom-3 m-0 rounded-row bg-black/80 px-4 py-2 text-center text-caption"
              role="status"
            >
              {{ 'live.room.reconnecting' | transloco }}
            </p>
          }
          @if (soundBlocked()) {
            <div class="absolute inset-0 flex items-center justify-center bg-black/60">
              <button appButton type="button" variant="accent" (click)="playSound()">
                <app-icon name="volume" [size]="18" />{{ 'live.room.playSound' | transloco }}
              </button>
            </div>
          }
        </div>

        <div class="flex flex-wrap items-center gap-2 p-3">
          @if (host()) {
            <button
              appButton
              type="button"
              size="sm"
              [variant]="mic() ? 'ink' : 'outline'"
              [attr.aria-pressed]="mic()"
              [disabled]="state() !== 'open'"
              (click)="toggle('mic')"
            >
              <app-icon [name]="mic() ? 'mic' : 'mic-off'" [size]="16" />{{
                (mic() ? 'live.room.micOn' : 'live.room.micOff') | transloco
              }}
            </button>
            <button
              appButton
              type="button"
              size="sm"
              [variant]="ownCamera() ? 'ink' : 'outline'"
              [attr.aria-pressed]="ownCamera()"
              [disabled]="state() !== 'open'"
              (click)="toggle('camera')"
            >
              <app-icon [name]="ownCamera() ? 'video' : 'video-off'" [size]="16" />{{
                (ownCamera() ? 'live.room.cameraOn' : 'live.room.cameraOff') | transloco
              }}
            </button>
            @if (canShareScreen) {
              <button
                appButton
                type="button"
                size="sm"
                [variant]="ownScreen() ? 'ink' : 'outline'"
                [attr.aria-pressed]="ownScreen()"
                [disabled]="state() !== 'open'"
                (click)="toggle('screen')"
              >
                <app-icon name="monitor" [size]="16" />{{
                  (ownScreen() ? 'live.room.stopScreen' : 'live.room.shareScreen') | transloco
                }}
              </button>
            }
            @if (recordAs() && canRecord) {
              <button
                appButton
                type="button"
                size="sm"
                [variant]="recorder.state() === 'on' ? 'ink' : 'outline'"
                [attr.aria-pressed]="recorder.state() === 'on'"
                [loading]="recorder.state() === 'starting' || recorder.state() === 'saving'"
                [disabled]="state() !== 'open'"
                (click)="toggleRecording()"
              >
                <app-icon name="live" [size]="16" />{{
                  (recorder.state() === 'on' ? 'live.recording.stop' : 'live.recording.start')
                    | transloco
                }}
              </button>
            }
          } @else if (canSpeak()) {
            <button
              appButton
              type="button"
              size="sm"
              [variant]="mic() ? 'ink' : 'accent'"
              [attr.aria-pressed]="mic()"
              (click)="toggle('mic')"
            >
              <app-icon [name]="mic() ? 'mic' : 'mic-off'" [size]="16" />{{
                (mic() ? 'live.room.micOn' : 'live.room.openMic') | transloco
              }}
            </button>
          } @else if (raiseHand()) {
            <button
              appButton
              type="button"
              size="sm"
              [variant]="hand() ? 'ink' : 'outline'"
              [attr.aria-pressed]="hand()"
              [loading]="busy() === 'hand'"
              [disabled]="state() !== 'open'"
              (click)="toggleHand()"
            >
              <app-icon name="hand" [size]="16" />{{
                (hand() ? 'live.room.lowerHand' : 'live.room.raiseHand') | transloco
              }}
            </button>
          }
          <span class="flex-1"></span>
          @if (canFullscreen) {
            <button
              type="button"
              class="lx-icon-btn"
              [attr.aria-label]="'live.room.fullscreen' | transloco"
              [title]="'live.room.fullscreen' | transloco"
              (click)="fullscreen()"
            >
              <app-icon name="expand" [size]="16" />
            </button>
          }
          <button appButton type="button" variant="ghost" size="sm" (click)="leave()">
            <app-icon name="logout" [size]="16" />{{ 'live.room.leave' | transloco }}
          </button>
          @if (host()) {
            <button appButton type="button" variant="accent" size="sm" (click)="asking.set(true)">
              {{ 'live.room.end' | transloco }}
            </button>
          }
        </div>
        @if (asking()) {
          <div class="flex flex-wrap items-center gap-2 bg-accent-soft px-4 py-3">
            <span class="flex-1 text-caption text-accent-text">{{
              'live.room.endConfirm' | transloco
            }}</span>
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              [loading]="ending()"
              (click)="endClass()"
            >
              {{ 'live.room.endYes' | transloco }}
            </button>
            <button appButton type="button" variant="ghost" size="sm" (click)="asking.set(false)">
              {{ 'common.cancel' | transloco }}
            </button>
          </div>
        }
        @if (!host() && canSpeak() && !mic()) {
          <p class="m-0 bg-positive-soft px-4 py-2.5 text-caption text-positive" role="status">
            {{ 'live.room.maySpeak' | transloco }}
          </p>
        } @else if (hand()) {
          <p class="m-0 bg-row px-4 py-2.5 text-caption text-muted" role="status">
            {{ 'live.room.handUp' | transloco }}
          </p>
        }
        @if (host() && recordAs()?.auto && !canRecord) {
          <p class="m-0 bg-accent-soft px-4 py-2.5 text-caption text-accent-text" role="status">
            {{ 'live.recording.unsupported' | transloco }}
          </p>
        } @else if (host() && recorder.problem()) {
          <p class="m-0 bg-accent-soft px-4 py-2.5 text-caption text-accent-text" role="alert">
            {{ recorder.problem()! | transloco }}
          </p>
        }
        @if (problem(); as p) {
          <p class="m-0 bg-accent-soft px-4 py-2.5 text-caption text-accent-text" role="alert">
            {{ p | transloco }}
          </p>
        }
      </section>

      @if (host()) {
        <section class="flex max-h-[80vh] flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 flex items-center gap-2 text-body font-semibold">
            <span class="flex-1">{{ 'live.room.people' | transloco }}</span>
            @if (hands(); as n) {
              <span
                class="num flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
              >
                <app-icon name="hand" [size]="13" />{{ n | lxNumber }}
              </span>
            }
          </h2>
          @if (!students().length) {
            <p class="m-0 text-caption text-muted">{{ 'live.room.nobody' | transloco }}</p>
          }
          <ul class="m-0 flex list-none flex-col gap-1 overflow-y-auto p-0">
            @for (p of listed(); track p.id) {
              <li class="flex items-center gap-2 rounded-row bg-row px-3 py-2">
                @if (p.hand) {
                  <app-icon name="hand" [size]="15" class="flex-none text-accent-text" />
                } @else if (p.speaker) {
                  <app-icon
                    [name]="p.mic ? 'mic' : 'mic-off'"
                    [size]="15"
                    class="flex-none"
                    [class.text-positive]="p.talking"
                  />
                }
                <span class="min-w-0 flex-1 truncate text-caption"
                  ><bdi>{{ p.name }}</bdi></span
                >
                @if (p.hand || p.speaker) {
                  <button
                    appButton
                    type="button"
                    size="sm"
                    [variant]="p.speaker ? 'outline' : 'ink'"
                    [loading]="busy() === p.id"
                    (click)="letSpeak(p, !p.speaker)"
                  >
                    {{ (p.speaker ? 'live.room.stopSpeaking' : 'live.room.letSpeak') | transloco }}
                  </button>
                } @else {
                  <button
                    type="button"
                    class="lx-icon-btn flex-none"
                    [disabled]="busy() === p.id"
                    [attr.aria-label]="'live.room.letSpeakName' | transloco: { name: p.name }"
                    [title]="'live.room.letSpeak' | transloco"
                    (click)="letSpeak(p, true)"
                  >
                    <app-icon name="mic" [size]="15" />
                  </button>
                }
              </li>
            }
          </ul>
          @if (students().length > listed().length) {
            <span class="num text-tag text-muted">{{
              'live.room.more' | transloco: { n: students().length - listed().length }
            }}</span>
          }
        </section>
      }
    </div>
    <div #sound hidden></div>
  `,
})
export class LiveRoom implements OnInit {
  readonly ticket = input.required<LiveTicket>();
  readonly host = input(false);
  /** The class is being ended by the page. */
  readonly ending = input(false);
  /** A student's hand; absent for the team listening in. */
  readonly raiseHand = input<((up: boolean) => Promise<void>) | null>(null);
  /** The teacher's word on who speaks. */
  readonly setSpeaker = input<((studentId: string, allowed: boolean) => Promise<void>) | null>(
    null,
  );
  /** The class this host may record (M7.3); `auto`: from the moment they enter. */
  readonly recordAs = input<{ liveId: string; auto: boolean } | null>(null);
  readonly left = output<LiveLeft>();
  /** The teacher ends the class for everyone. */
  readonly end = output();

  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly sound = viewChild.required<ElementRef<HTMLElement>>('sound');

  protected readonly state = signal<'connecting' | 'open' | 'reconnecting'>('connecting');
  protected readonly people = signal<LivePerson[]>([]);
  /** The teacher's pictures. */
  protected readonly camera = signal<Track | null>(null);
  protected readonly screen = signal<Track | null>(null);
  protected readonly ownCamera = signal(false);
  protected readonly ownScreen = signal(false);
  protected readonly mic = signal(false);
  protected readonly canSpeak = signal(false);
  protected readonly soundBlocked = signal(false);
  protected readonly problem = signal<string | null>(null);
  /** 'hand', or the student being let to speak. */
  protected readonly busy = signal<string | null>(null);
  protected readonly asking = signal(false);

  protected readonly main = computed(() => this.screen() ?? this.camera());
  protected readonly teacher = computed(() => this.people().find((p) => p.host) ?? null);
  protected readonly students = computed(() => this.people().filter(isStudent));
  protected readonly listed = computed(() => this.students().slice(0, LISTED));
  protected readonly hands = computed(() => this.people().filter((p) => p.hand).length);
  protected readonly hand = computed(() => this.people().some((p) => p.me && p.hand));
  protected readonly talking = computed(() =>
    this.people()
      .filter((p) => p.talking)
      .slice(0, 3)
      .map((p) => p.name),
  );

  private readonly native = inject(NATIVE_APP);
  /** Not from the phone app (D124 rule 12). */
  protected readonly canShareScreen =
    !this.native && 'getDisplayMedia' in (navigator.mediaDevices ?? {});
  protected readonly canFullscreen = document.fullscreenEnabled;

  protected readonly recorder = inject(LiveRecorder);
  protected readonly canRecord = this.recorder.supported();
  /** Some host's browser records the class; everyone in it is told. */
  protected readonly recorded = signal(false);
  protected readonly clock = computed(() => {
    const s = this.recorder.seconds();
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(Math.floor(s / 60))}:${two(s % 60)}`;
  });

  private room: Room | null = null;
  private closed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.closed = true;
      this.recorder.stop();
      void this.room?.disconnect();
    });
  }

  ngOnInit(): void {
    void this.connect();
  }

  private async connect(): Promise<void> {
    try {
      const live = await import('livekit-client');
      if (this.closed) return;
      const room = new live.Room({ adaptiveStream: true, dynacast: true });
      this.room = room;
      const { RoomEvent: E, DisconnectReason: R } = live;
      const sounds = new Map<Track, HTMLMediaElement>();
      const refresh = () => this.refresh(live.Track.Source);
      for (const event of [
        E.ParticipantConnected,
        E.ParticipantDisconnected,
        E.ParticipantAttributesChanged,
        E.ParticipantPermissionsChanged,
        E.ActiveSpeakersChanged,
        E.TrackMuted,
        E.TrackUnmuted,
        E.LocalTrackPublished,
        E.LocalTrackUnpublished,
      ] as const) {
        room.on(event, refresh);
      }
      room
        .on(E.TrackSubscribed, (track) => {
          if (track.kind === live.Track.Kind.Audio) {
            const element = track.attach();
            sounds.set(track, element);
            this.sound().nativeElement.append(element);
          }
          refresh();
        })
        .on(E.TrackUnsubscribed, (track) => {
          sounds.get(track)?.remove();
          sounds.delete(track);
          refresh();
        })
        .on(E.AudioPlaybackStatusChanged, () => this.soundBlocked.set(!room.canPlaybackAudio))
        .on(E.Reconnecting, () => this.state.set('reconnecting'))
        .on(E.Reconnected, () => {
          this.state.set('open');
          refresh();
        })
        .on(E.Disconnected, (reason) => {
          this.close(
            reason === R.ROOM_DELETED
              ? 'ended'
              : reason === R.DUPLICATE_IDENTITY
                ? 'elsewhere'
                : 'lost',
          );
        });
      const { url, token } = this.ticket();
      await room.connect(url, token);
      if (this.closed) {
        await room.disconnect();
        return;
      }
      this.state.set('open');
      this.soundBlocked.set(!room.canPlaybackAudio);
      refresh();
      // The teacher starts with sound and picture; each device may be missing on its own.
      if (this.host()) {
        await this.toggle('mic', true);
        await this.toggle('camera', true);
        if (this.recordAs()?.auto && this.canRecord) this.startRecording();
      }
    } catch {
      this.close('lost');
    }
  }

  /** Says once why the room closed; the page then takes it off. */
  private close(why: LiveLeft): void {
    if (this.closed) return;
    this.closed = true;
    this.recorder.stop();
    void this.room?.disconnect();
    this.left.emit(why);
  }

  protected leave(): void {
    this.close('left');
  }

  /** Reads the room as it is now. */
  private refresh(source: typeof Track.Source): void {
    const room = this.room;
    if (!room) return;
    const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
    const isHost = (p: Participant) => p.attributes['role'] === LIVE_HOST_ROLE;
    this.people.set(
      orderPeople(
        all.map((p) => ({
          id: p.identity,
          name: p.name || p.identity,
          host: isHost(p),
          me: p === room.localParticipant,
          hand: p.attributes['hand'] === '1',
          speaker: !isHost(p) && !!p.permissions?.canPublish,
          mic: p.isMicrophoneEnabled,
          talking: p.isSpeaking,
        })),
      ),
    );
    this.recorded.set(all.some((p) => isHost(p) && p.attributes['recording'] === '1'));
    const picture = (of: Track.Source) =>
      all
        .filter(isHost)
        .map((p) => p.getTrackPublication(of))
        .find((t) => t?.track && !t.isMuted)?.track ?? null;
    this.camera.set(picture(source.Camera));
    this.screen.set(picture(source.ScreenShare));
    const me = room.localParticipant;
    this.mic.set(me.isMicrophoneEnabled);
    this.ownCamera.set(me.isCameraEnabled);
    this.ownScreen.set(me.isScreenShareEnabled);
    this.canSpeak.set(!!me.permissions?.canPublish);
  }

  protected async toggle(what: 'mic' | 'camera' | 'screen', on?: boolean): Promise<void> {
    const me = this.room?.localParticipant;
    if (!me) return;
    try {
      if (what === 'mic') await me.setMicrophoneEnabled(on ?? !this.mic());
      else if (what === 'camera') await me.setCameraEnabled(on ?? !this.ownCamera());
      else await me.setScreenShareEnabled(on ?? !this.ownScreen(), { audio: true });
      this.problem.set(null);
    } catch (error) {
      // Closing the browser's "choose a screen" window is not a problem.
      if (what === 'screen' && (error as Error).name === 'NotAllowedError') return;
      // In the app the phone's settings decide, not a browser's.
      this.problem.set(this.native ? 'app.micBlocked' : `live.room.problem.${what}`);
    }
  }

  protected toggleRecording(): void {
    if (this.recorder.state() === 'on') this.recorder.stop();
    else this.startRecording();
  }

  /** The last seconds are stored while the class closes. */
  protected endClass(): void {
    this.recorder.stop();
    this.end.emit();
  }

  private startRecording(): void {
    const as = this.recordAs();
    if (!as || this.closed) return;
    void this.recorder.start(as.liveId, () => {
      const people = this.room
        ? [this.room.localParticipant, ...this.room.remoteParticipants.values()]
        : [];
      return {
        screen: this.screen()?.mediaStreamTrack ?? null,
        camera: this.camera()?.mediaStreamTrack ?? null,
        sounds: people
          .flatMap((p) => [...p.audioTrackPublications.values()])
          .flatMap((t) => (t.track && !t.isMuted ? [t.track.mediaStreamTrack] : [])),
      };
    });
  }

  protected async toggleHand(): Promise<void> {
    await this.ask('hand', () => this.raiseHand()!(!this.hand()));
  }

  protected async letSpeak(person: LivePerson, allowed: boolean): Promise<void> {
    await this.ask(person.id, () => this.setSpeaker()!(person.id, allowed));
  }

  private async ask(what: string, run: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(what);
    try {
      await run();
      this.problem.set(null);
    } catch (e) {
      this.problem.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async playSound(): Promise<void> {
    await this.room?.startAudio();
  }

  protected async fullscreen(): Promise<void> {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await this.stage().nativeElement.requestFullscreen();
  }
}
