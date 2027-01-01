import { Inject, Injectable } from '@nestjs/common';
import { BUNNY_STREAM, type BunnyStream } from '../../../common/video/bunny-stream.js';
import type { Tx } from '../../../database/database.service.js';
import { VideoStreamRepository } from '../infrastructure/video-stream.repository.js';

/** Where a video plays from in several qualities (M12.3c), once the worker has made that copy. */
@Injectable()
export class VideoStreams {
  constructor(
    private readonly repo: VideoStreamRepository,
    @Inject(BUNNY_STREAM) private readonly bunny: BunnyStream | null,
  ) {}

  /** Null: it has no such copy (yet), and plays from our own file. */
  async addressOf(tx: Tx, mediaAssetId: string, ttlSeconds: number): Promise<string | null> {
    if (!this.bunny) return null;
    const videoId = await this.repo.ready(tx, mediaAssetId);
    return videoId && this.bunny.playUrl(videoId, ttlSeconds);
  }
}
