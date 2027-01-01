import { createHash, type Hash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { BUNNY_STREAM, type BunnyStream } from '../common/video/bunny-stream.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import {
  MEDIA_STORAGE,
  type MediaStorage,
} from '../modules/content/application/media-storage.port.js';
import type {
  MediaAssetRow,
  VideoStreamRow,
} from '../modules/content/infrastructure/media.schema.js';
import { VideoStreamRepository } from '../modules/content/infrastructure/video-stream.repository.js';

const PIECE_BYTES = 1024 * 1024;
/** A run starts no new video after this long; the next goes on from there. */
const RUN_MS = 20 * 60_000;
/** Times a copy may come out wrong before the video is left to play from our own file. */
const MAX_TRIES = 3;
/** The service is most likely down after this many in one run; the rest wait for the next. */
const MAX_FAILURES = 3;
const ENCODING_MS = 24 * 3_600_000;
const ADMIN = { platformAdmin: true };

/**
 * Sends each video to Bunny Stream once it is ready here (M12.3c), and lets it play from there when
 * its qualities are made and it is the same video. Until then, or if that fails, it plays from our
 * own file, which stays either way. Videos from before the service was set up go the same way.
 */
@Injectable()
export class VideoSender {
  private readonly logger = new Logger(VideoSender.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: VideoStreamRepository,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(BUNNY_STREAM) private readonly bunny: BunnyStream | null,
  ) {}

  /** Returns how many videos were deleted there, became playable, or were sent. */
  async run(): Promise<number> {
    const bunny = this.bunny;
    if (!bunny) return 0;
    const started = Date.now();
    let done = (await this.removeGone(bunny)) + (await this.checkEncoding(bunny));
    const failed: string[] = [];
    while (Date.now() - started < RUN_MS && failed.length < MAX_FAILURES) {
      const next = await this.admin((tx) => this.repo.next(tx, failed));
      if (!next) break;
      try {
        await this.send(bunny, next.asset, next.stream);
        done++;
      } catch (error) {
        // To the back of the queue, and tried for as long as it takes: it may be the network.
        const tries = Math.min((next.stream?.tries ?? 0) + 1, MAX_TRIES - 1);
        await this.admin((tx) => this.repo.save(tx, { ...keyOf(next.asset), tries }));
        this.logger.error(`Could not send video ${next.asset.id}: ${String(error)}`);
        failed.push(next.asset.id);
      }
      // A long queue does not keep a finished video, or a deleted one, waiting.
      done += (await this.removeGone(bunny)) + (await this.checkEncoding(bunny));
    }
    if (failed.length > 0) throw new Error(`Videos not sent: ${failed.join(', ')}`);
    return done;
  }

  private async removeGone(bunny: BunnyStream): Promise<number> {
    const gone = await this.admin((tx) => this.repo.removed(tx));
    for (const stream of gone) {
      if (stream.videoId) await bunny.remove(stream.videoId);
      await this.admin((tx) => this.repo.forget(tx, stream.mediaAssetId));
    }
    return gone.length;
  }

  private async checkEncoding(bunny: BunnyStream): Promise<number> {
    let ready = 0;
    for (const { stream, durationSeconds } of await this.admin((tx) => this.repo.encoding(tx))) {
      const video = await bunny.find(stream.videoId!);
      let problem: string | null = null;
      if (!video) problem = 'it is not there';
      else if (video.state === 'BROKEN') problem = 'it could not be encoded';
      else if (video.state === 'WORKING') {
        if (Date.now() - (stream.sentAt?.getTime() ?? 0) < ENCODING_MS) continue;
        problem = 'encoding took over a day';
      } else if (video.sha256 && video.sha256 !== stream.sha256) problem = 'another file arrived';
      else if (!sameLength(video.lengthSeconds, durationSeconds ?? 0)) {
        problem = `it is ${video.lengthSeconds} seconds long, not ${durationSeconds}`;
      }
      if (problem) await this.discard(bunny, stream, problem);
      else {
        await this.admin((tx) => this.repo.save(tx, { ...keyOf(stream), state: 'READY' }));
        ready++;
      }
    }
    return ready;
  }

  /** Our own file is still there, so a bad copy costs nothing but the sending. */
  private async discard(bunny: BunnyStream, stream: VideoStreamRow, why: string): Promise<void> {
    const tries = stream.tries + 1;
    const state = tries < MAX_TRIES ? 'SENDING' : 'FAILED';
    this.logger.error(`The copy of video ${stream.mediaAssetId} is no good (${state}): ${why}`);
    if (stream.videoId) await bunny.remove(stream.videoId);
    await this.admin((tx) =>
      this.repo.save(tx, { ...keyOf(stream), state, tries, videoId: null, sha256: null }),
    );
  }

  private async send(
    bunny: BunnyStream,
    asset: MediaAssetRow,
    before: VideoStreamRow | null,
  ): Promise<void> {
    const key = keyOf(asset);
    // A run that was cut short left half a video there.
    if (before?.videoId) await bunny.remove(before.videoId);
    const size = await this.storage.storedBytes(asset.providerRef);
    if (size === 0) {
      this.logger.error(`Video ${asset.id} has no file`);
      await this.admin((tx) => this.repo.save(tx, { ...key, state: 'FAILED', videoId: null }));
      return;
    }
    const videoId = await bunny.create(asset.id);
    // Written down before the bytes go: whatever happens next, it can be found and deleted.
    await this.admin((tx) => this.repo.save(tx, { ...key, state: 'SENDING', videoId }));
    const hash = createHash('sha256');
    await bunny.upload(videoId, this.pieces(asset.providerRef, size, hash), size);
    await this.admin((tx) =>
      this.repo.save(tx, {
        ...key,
        state: 'ENCODING',
        sha256: hash.digest('hex'),
        sentAt: new Date(),
      }),
    );
  }

  private async *pieces(ref: string, size: number, hash: Hash): AsyncGenerator<Uint8Array> {
    const read = this.storage.reader(ref);
    for (let at = 0; at < size; at += PIECE_BYTES) {
      const piece = await read(at, PIECE_BYTES);
      hash.update(piece);
      yield piece;
    }
  }

  private admin<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(work, ADMIN);
  }
}

const keyOf = (video: VideoStreamRow | MediaAssetRow) => ({
  mediaAssetId: 'mediaAssetId' in video ? video.mediaAssetId : video.id,
  workspaceId: video.workspaceId,
});

/** The service rounds, and its sound or picture may end a moment apart from ours. */
const sameLength = (a: number, b: number) => Math.abs(a - b) <= Math.max(3, b * 0.01);
