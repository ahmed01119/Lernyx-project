import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { type LiveDetail, type LiveRecordingTicket, UPLOAD_CHUNK_BYTES } from '@edu/shared';
import { firstValueFrom, Subject } from 'rxjs';
import { toApiError } from '../../core/api/api-error';
import { MediaApi } from '../courses/media.api';
import { canMix, ClassMixer, type ClassSources } from './class-mixer';
import { GrowingUpload } from './growing-upload';
import { LiveApi } from './live.api';

const FORMAT = 'video/mp4;codecs=avc1.42E01F,mp4a.40.2';
/** About 700 MB an hour. */
const VIDEO_BITS = 1_500_000;
const AUDIO_BITS = 96_000;
/** A part every few seconds: that much is lost at most when the page dies. */
const PART_MS = 4000;
/** Stops this far before the storage is full, so the last part still fits. */
const SPARE_BYTES = 20 * 1024 * 1024;

export type RecorderState = 'off' | 'starting' | 'on' | 'saving';

/**
 * Records a live class in the teacher's browser (M7.3) and sends it as it goes. Kept outside the
 * page, so the last part is sent after the teacher leaves the room.
 */
@Injectable({ providedIn: 'root' })
export class LiveRecorder {
  private readonly api = inject(LiveApi);
  private readonly media = inject(MediaApi);

  readonly state = signal<RecorderState>('off');
  readonly seconds = signal(0);
  /** Translation key of what went wrong; the class goes on without its recording. */
  readonly problem = signal<string | null>(null);
  readonly busy = computed(() => this.state() !== 'off');
  /** A recording was kept: the class as it is now. */
  readonly finished = new Subject<LiveDetail>();

  private recorder: MediaRecorder | null = null;
  /** The recording under way, until its last part is stored. */
  private running: Promise<void> = Promise.resolve();
  private stopAsked = false;

  constructor() {
    globalThis.window?.addEventListener('beforeunload', (event) => {
      if (this.busy()) event.preventDefault();
    });
  }

  supported(): boolean {
    return canMix() && MediaRecorder.isTypeSupported(FORMAT);
  }

  /** Starts once an earlier recording has been stored. */
  async start(liveId: string, sources: () => ClassSources): Promise<void> {
    if (this.state() === 'starting' || this.state() === 'on') return;
    this.stopAsked = false;
    await this.running;
    if (this.stopAsked || this.busy()) return;
    this.state.set('starting');
    this.problem.set(null);
    this.seconds.set(0);
    let ticket: LiveRecordingTicket;
    try {
      ticket = await this.api.startRecording(liveId);
    } catch (e) {
      this.problem.set(toApiError(e).messageKey);
      this.state.set('off');
      return;
    }
    this.running = this.record(liveId, ticket, sources);
  }

  /** Stops recording; the last part goes on being sent. */
  stop(): void {
    this.stopAsked = true;
    if (this.recorder?.state === 'recording') this.recorder.stop();
  }

  private async record(
    liveId: string,
    ticket: LiveRecordingTicket,
    sources: () => ClassSources,
  ): Promise<void> {
    const upload = new GrowingUpload(
      {
        send: (offset, chunk) =>
          firstValueFrom(this.media.sendChunk(ticket.uploadUrl, offset, chunk, () => undefined)),
        received: () => this.media.received(ticket.uploadUrl),
        isFinal: (e) => e instanceof HttpErrorResponse && [404, 410, 413].includes(e.status),
      },
      UPLOAD_CHUNK_BYTES,
    );
    try {
      await this.capture(ticket, sources, upload);
    } catch {
      this.problem.set('live.recording.failed');
    }
    this.recorder = null;
    this.state.set('saving');
    upload.close();
    await upload.done.catch(() => this.problem.set('live.recording.cut'));
    await this.finish(liveId, ticket.id, upload.sent);
    this.state.set('off');
  }

  /** Until it is stopped, or the storage is nearly full. */
  private async capture(
    ticket: LiveRecordingTicket,
    sources: () => ClassSources,
    upload: GrowingUpload,
  ): Promise<void> {
    let since = 0;
    const mixer = new ClassMixer(sources, () => {
      if (since) this.seconds.set(Math.floor((performance.now() - since) / 1000));
    });
    try {
      const recorder = new MediaRecorder(mixer.stream, {
        mimeType: FORMAT,
        videoBitsPerSecond: VIDEO_BITS,
        audioBitsPerSecond: AUDIO_BITS,
        // Each part begins with a whole picture, so it plays without the ones after it.
        videoKeyFrameIntervalDuration: PART_MS,
      } as MediaRecorderOptions);
      let bytes = 0;
      const over = new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve();
        recorder.onerror = () => reject(new Error('recorder'));
      });
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        bytes += data.size;
        upload.add(data);
        if (bytes > ticket.maxBytes - SPARE_BYTES && recorder.state === 'recording') {
          this.problem.set('live.recording.full');
          recorder.stop();
        }
      };
      // The storage refused more: what it holds is kept.
      upload.done.catch(() => recorder.state === 'recording' && recorder.stop());
      recorder.start(PART_MS);
      since = performance.now();
      this.recorder = recorder;
      this.state.set('on');
      if (this.stopAsked) recorder.stop();
      await over;
    } finally {
      mixer.close();
    }
  }

  /** The API makes the video of it. Tried again while the connection is down. */
  private async finish(liveId: string, id: string, sizeBytes: number): Promise<void> {
    for (let wait = 1000; ; wait = Math.min(wait * 2, 15_000)) {
      try {
        this.finished.next(await this.api.finishRecording(liveId, id, sizeBytes));
        return;
      } catch (e) {
        if (e instanceof HttpErrorResponse && e.status > 0 && e.status < 500) {
          this.problem.set(toApiError(e).messageKey);
          return;
        }
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
}
