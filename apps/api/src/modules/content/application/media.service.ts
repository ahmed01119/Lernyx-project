import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  GiB,
  MEDIA_PER_LESSON,
  UPLOAD_CHUNK_BYTES,
  type createUploadSchema,
  type MediaSummary,
  type MediaUrl,
  type StorageUsage,
  type UploadTicket,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { matchesKind, videoDurationSeconds } from '../domain/file-format.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { MEDIA_STORAGE, type MediaStorage, type StoredFile } from './media-storage.port.js';

type CreateUpload = z.output<typeof createUploadSchema>;

/** How long a play or open address stays valid. */
const FILE_URL_TTL_SECONDS = 3 * 3600;

/**
 * Lesson media (M1.2): opens uploads within the plan's storage, checks each finished file by its
 * content (and reads a video's length), and removes files with their bytes.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly content: ContentRepository,
    private readonly media: MediaRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditLogWriter,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  async startUpload(lessonId: string, input: CreateUpload): Promise<UploadTicket> {
    const actor = actingMember();
    const asset = await this.database.transaction(async (tx) => {
      await this.lockedLesson(tx, lessonId);
      if ((await this.media.countForLesson(tx, lessonId)) >= MEDIA_PER_LESSON) {
        throw new AppError('MEDIA_LIMIT_REACHED', HttpStatus.CONFLICT, {
          extensions: { limit: MEDIA_PER_LESSON },
        });
      }
      const usage = await this.usageIn(tx, actor.workspaceId);
      if (usage.usedBytes + input.sizeBytes > usage.limitBytes) {
        throw new AppError('STORAGE_LIMIT_REACHED', HttpStatus.CONFLICT, {
          extensions: { ...usage },
        });
      }
      const row = await this.media.insertAsset(tx, {
        workspaceId: actor.workspaceId,
        kind: input.kind,
        provider: this.storage.provider,
        providerRef: this.storage.newRef(actor.workspaceId),
        fileName: input.fileName,
        contentType: contentTypeOf(input.kind, input.fileName),
        sizeBytes: input.sizeBytes,
        createdByUserId: actor.userId,
      });
      await this.media.link(tx, {
        workspaceId: actor.workspaceId,
        lessonId,
        mediaAssetId: row.id,
      });
      return row;
    });
    return {
      media: toMediaSummary(asset),
      uploadUrl: await this.storage.uploadUrl(stored(asset)),
      chunkBytes: UPLOAD_CHUNK_BYTES,
    };
  }

  /** Called by the browser after the last chunk: checks the file and makes it available. */
  async complete(mediaId: string): Promise<MediaSummary> {
    const outcome = await this.database.transaction<{ media: MediaSummary } | { refused: string }>(
      async (tx) => {
        const asset = await this.found(tx, mediaId);
        if (asset.status !== 'UPLOADING') return { media: toMediaSummary(asset) };
        const received = await this.storage.storedBytes(asset.providerRef);
        if (received < asset.sizeBytes) {
          throw new AppError('UPLOAD_INCOMPLETE', HttpStatus.CONFLICT, {
            extensions: { receivedBytes: received },
          });
        }
        const read = this.storage.reader(asset.providerRef);
        const durationSeconds =
          asset.kind === 'VIDEO' ? await videoDurationSeconds(read, received) : null;
        const valid =
          received === asset.sizeBytes &&
          matchesKind(asset.kind, await read(0, 1024)) &&
          (asset.kind !== 'VIDEO' || durationSeconds !== null);
        if (!valid) {
          // The row stays (FAILED, shown to the teacher); the bytes go after the commit.
          await this.media.updateAsset(tx, asset.id, { status: 'FAILED' });
          return { refused: asset.providerRef };
        }
        const ready = await this.media.updateAsset(tx, asset.id, {
          status: 'READY',
          durationSeconds,
          readyAt: new Date(),
        });
        await this.audit.record(tx, {
          action: 'content.media.upload',
          entityType: 'media_asset',
          entityId: asset.id,
          after: { kind: asset.kind, fileName: asset.fileName, sizeBytes: asset.sizeBytes },
        });
        return { media: toMediaSummary(ready) };
      },
    );
    if ('refused' in outcome) {
      await this.removeBytes([outcome.refused]);
      throw new AppError('MEDIA_INVALID_FILE', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return outcome.media;
  }

  async remove(mediaId: string): Promise<void> {
    const refs = await this.database.transaction(async (tx) => {
      const asset = await this.found(tx, mediaId);
      const link = await this.media.lessonOf(tx, mediaId);
      if (link) await this.content.lockCourse(tx, link.courseId);
      const released = await this.media.release(tx, [asset.id]);
      await this.audit.record(tx, {
        action: 'content.media.delete',
        entityType: 'media_asset',
        entityId: asset.id,
        before: { fileName: asset.fileName, sizeBytes: asset.sizeBytes, lessonId: link?.lessonId },
      });
      return released;
    });
    await this.removeBytes(refs);
  }

  async url(mediaId: string): Promise<MediaUrl> {
    const asset = await this.database.transaction((tx) => this.found(tx, mediaId));
    if (asset.status !== 'READY') throw new AppError('MEDIA_NOT_READY', HttpStatus.CONFLICT);
    return {
      url: await this.storage.fileUrl(stored(asset), FILE_URL_TTL_SECONDS),
      expiresAt: new Date(Date.now() + FILE_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async usage(): Promise<StorageUsage> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.usageIn(tx, workspaceId));
  }

  /**
   * Releases the media of lessons about to be deleted, in the caller's transaction. Returns the
   * storage keys; pass them to `removeBytes` after the commit.
   */
  async releaseForLessons(tx: Tx, lessonIds: string[]): Promise<string[]> {
    const rows = await this.media.forLessons(tx, lessonIds);
    return this.media.release(
      tx,
      rows.map((r) => r.asset.id),
    );
  }

  /** Deletes stored bytes. A failure is logged, not thrown: the rows are already gone. */
  async removeBytes(refs: string[]): Promise<void> {
    for (const ref of refs) {
      try {
        await this.storage.remove(ref);
      } catch (error) {
        this.logger.warn(`Could not delete media ${ref}: ${String(error)}`);
      }
    }
  }

  /** Media of each lesson, for the course outline. */
  async forLessons(tx: Tx, lessonIds: string[]): Promise<Map<string, MediaSummary[]>> {
    const result = new Map<string, MediaSummary[]>();
    for (const { lessonId, asset } of await this.media.forLessons(tx, lessonIds)) {
      const list = result.get(lessonId) ?? [];
      list.push(toMediaSummary(asset));
      result.set(lessonId, list);
    }
    return result;
  }

  private async usageIn(tx: Tx, workspaceId: string): Promise<StorageUsage> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    return {
      usedBytes: await this.media.usedBytes(tx, workspaceId),
      limitBytes: plan.limits.maxStorageGb * GiB,
    };
  }

  private async lockedLesson(tx: Tx, lessonId: string) {
    const lesson = await this.content.findLesson(tx, lessonId);
    const course = lesson && (await this.content.lockCourse(tx, lesson.courseId));
    if (!lesson || !course) throw new AppError('LESSON_NOT_FOUND', HttpStatus.NOT_FOUND);
    return lesson;
  }

  private async found(tx: Tx, mediaId: string): Promise<MediaAssetRow> {
    const asset = await this.media.findAsset(tx, mediaId);
    if (!asset) throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
    return asset;
  }
}

function contentTypeOf(kind: MediaAssetRow['kind'], fileName: string): string {
  if (kind === 'DOCUMENT') return 'application/pdf';
  return fileName.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
}

export function stored(asset: MediaAssetRow): StoredFile {
  return {
    ref: asset.providerRef,
    sizeBytes: asset.sizeBytes,
    contentType: asset.contentType,
    fileName: asset.fileName,
  };
}

export function toMediaSummary(asset: MediaAssetRow): MediaSummary {
  return {
    id: asset.id,
    kind: asset.kind,
    status: asset.status,
    fileName: asset.fileName,
    sizeBytes: asset.sizeBytes,
    durationSeconds: asset.durationSeconds,
    createdAt: asset.createdAt.toISOString(),
  };
}
