import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, isNull, notInArray, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type MediaAssetRow,
  mediaAssets,
  type VideoStreamRow,
  videoStreams,
} from './media.schema.js';

/** Data access for videos' copies at the video service. A workspace may only read its own. */
@Injectable()
export class VideoStreamRepository {
  /** The service's id of a copy that is ready to play. */
  async ready(tx: Tx, mediaAssetId: string): Promise<string | null> {
    const [row] = await tx
      .select({ videoId: videoStreams.videoId })
      .from(videoStreams)
      .where(and(eq(videoStreams.mediaAssetId, mediaAssetId), eq(videoStreams.state, 'READY')));
    return row?.videoId ?? null;
  }

  // ---- The worker ----

  /** The next video to send: one that failed goes after the others, then the newest first. */
  async next(
    tx: Tx,
    except: string[],
  ): Promise<{ asset: MediaAssetRow; stream: VideoStreamRow | null } | undefined> {
    const [row] = await tx
      .select({ asset: mediaAssets, stream: videoStreams })
      .from(mediaAssets)
      .leftJoin(videoStreams, eq(videoStreams.mediaAssetId, mediaAssets.id))
      .where(
        and(
          eq(mediaAssets.kind, 'VIDEO'),
          eq(mediaAssets.status, 'READY'),
          isNull(mediaAssets.deletedAt),
          notInArray(mediaAssets.id, except),
          or(isNull(videoStreams.mediaAssetId), eq(videoStreams.state, 'SENDING')),
        ),
      )
      .orderBy(asc(sql`coalesce(${videoStreams.tries}, 0)`), desc(mediaAssets.readyAt))
      .limit(1);
    return row;
  }

  encoding(tx: Tx): Promise<{ stream: VideoStreamRow; durationSeconds: number | null }[]> {
    return tx
      .select({ stream: videoStreams, durationSeconds: mediaAssets.durationSeconds })
      .from(videoStreams)
      .innerJoin(mediaAssets, eq(mediaAssets.id, videoStreams.mediaAssetId))
      .where(and(eq(videoStreams.state, 'ENCODING'), isNull(mediaAssets.deletedAt)))
      .orderBy(asc(videoStreams.sentAt));
  }

  /** Copies of videos that were removed here. */
  removed(tx: Tx): Promise<VideoStreamRow[]> {
    return tx
      .select({ stream: videoStreams })
      .from(videoStreams)
      .innerJoin(mediaAssets, eq(mediaAssets.id, videoStreams.mediaAssetId))
      .where(isNotNull(mediaAssets.deletedAt))
      .then((rows) => rows.map((row) => row.stream));
  }

  async save(
    tx: Tx,
    stream: Pick<VideoStreamRow, 'mediaAssetId' | 'workspaceId'> &
      Partial<Pick<VideoStreamRow, 'videoId' | 'state' | 'tries' | 'sha256' | 'sentAt'>>,
  ): Promise<void> {
    const { mediaAssetId, workspaceId, ...rest } = stream;
    await tx
      .insert(videoStreams)
      .values({ mediaAssetId, workspaceId, ...rest })
      .onConflictDoUpdate({ target: videoStreams.mediaAssetId, set: rest });
  }

  async forget(tx: Tx, mediaAssetId: string): Promise<void> {
    await tx.delete(videoStreams).where(eq(videoStreams.mediaAssetId, mediaAssetId));
  }
}
