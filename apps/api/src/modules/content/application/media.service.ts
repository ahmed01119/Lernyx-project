import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  GiB,
  MEDIA_PER_LESSON,
  MEDIA_RULES,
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
import { FileScans } from './file-scans.js';
import { actingTeacherId } from './teacher-scope.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { matchesKind, videoDurationSeconds } from '../domain/file-format.js';
import { BookRepository } from '../infrastructure/book.repository.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { MEDIA_STORAGE, type MediaStorage, type StoredFile } from './media-storage.port.js';
import { VideoStreams } from './video-streams.js';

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
    private readonly books: BookRepository,
    private readonly scans: FileScans,
    private readonly streams: VideoStreams,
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
      await this.checkRoom(tx, actor.workspaceId, input.sizeBytes);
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
        // A book's file is finished by the book (its pages are read and cut there).
        if (!(await this.media.lessonOf(tx, mediaId))) {
          throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
        }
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
        if (ready.kind === 'DOCUMENT') await this.toScan(tx, ready);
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
      else {
        // Not a lesson's: only a book's upload in progress may go this way (a cancelled upload).
        const book = await this.books.byUpload(tx, mediaId);
        if (!book) throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
        await this.books.update(tx, book.id, { uploadAssetId: null });
      }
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
    const { asset, streamUrl } = await this.database.transaction(async (tx) => {
      const found = await this.found(tx, mediaId);
      const address =
        found.kind === 'VIDEO'
          ? await this.streams.addressOf(tx, found.id, FILE_URL_TTL_SECONDS)
          : null;
      return { asset: found, streamUrl: address };
    });
    if (asset.status !== 'READY') throw new AppError('MEDIA_NOT_READY', HttpStatus.CONFLICT);
    return {
      url: await this.storage.fileUrl(stored(asset), FILE_URL_TTL_SECONDS),
      streamUrl,
      expiresAt: new Date(Date.now() + FILE_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async usage(): Promise<StorageUsage> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.usageIn(tx, workspaceId));
  }

  /**
   * Opens an upload that belongs to no lesson (a book's PDF, M1.6), within the plan's storage, in
   * the caller's transaction. Pass the row to `ticketFor` after the commit.
   */
  async newUpload(
    tx: Tx,
    input: { kind: MediaAssetRow['kind']; fileName: string; sizeBytes: number },
  ): Promise<MediaAssetRow> {
    const actor = actingMember();
    await this.checkRoom(tx, actor.workspaceId, input.sizeBytes);
    return this.media.insertAsset(tx, {
      workspaceId: actor.workspaceId,
      kind: input.kind,
      provider: this.storage.provider,
      providerRef: this.storage.newRef(actor.workspaceId),
      fileName: input.fileName,
      contentType: contentTypeOf(input.kind, input.fileName),
      sizeBytes: input.sizeBytes,
      createdByUserId: actor.userId,
    });
  }

  /**
   * Opens a video that is sent while it is being made (a live class's recording, M7.3), so its size
   * is not known yet: it may grow to `maxBytes`, what is left of the plan's storage or of one file.
   */
  async newGrowingVideo(
    tx: Tx,
    input: { fileName: string; minBytes: number },
  ): Promise<{ asset: MediaAssetRow; maxBytes: number }> {
    const actor = actingMember();
    await this.checkRoom(tx, actor.workspaceId, input.minBytes);
    const usage = await this.usageIn(tx, actor.workspaceId);
    const asset = await this.media.insertAsset(tx, {
      workspaceId: actor.workspaceId,
      kind: 'VIDEO',
      provider: this.storage.provider,
      providerRef: this.storage.newRef(actor.workspaceId),
      fileName: input.fileName,
      contentType: 'video/mp4',
      sizeBytes: 0,
      createdByUserId: actor.userId,
    });
    const maxBytes = Math.min(MEDIA_RULES.VIDEO.maxBytes, usage.limitBytes - usage.usedBytes);
    return { asset, maxBytes };
  }

  growingUploadUrl(asset: MediaAssetRow, maxBytes: number): Promise<string> {
    return this.storage.uploadUrl({ ...stored(asset), sizeBytes: maxBytes });
  }

  /** Stores bytes made on the server (a book's sample) as a ready file of the workspace. */
  async storeMade(
    tx: Tx,
    input: { fileName: string; bytes: Uint8Array },
  ): Promise<{ asset: MediaAssetRow; write: () => Promise<void> }> {
    const actor = actingMember();
    const ref = this.storage.newRef(actor.workspaceId);
    const row = await this.media.insertAsset(tx, {
      workspaceId: actor.workspaceId,
      kind: 'DOCUMENT',
      provider: this.storage.provider,
      providerRef: ref,
      fileName: input.fileName,
      contentType: 'application/pdf',
      sizeBytes: input.bytes.length,
      createdByUserId: actor.userId,
    });
    const asset = await this.media.updateAsset(tx, row.id, {
      status: 'READY',
      readyAt: new Date(),
    });
    // Cut from a file that is scanned itself, and still scanned: anyone may open it.
    await this.scans.add(tx, { ref, workspaceId: actor.workspaceId });
    return { asset, write: () => this.storage.write(ref, input.bytes) };
  }

  async ticketFor(asset: MediaAssetRow): Promise<UploadTicket> {
    return {
      media: toMediaSummary(asset),
      uploadUrl: await this.storage.uploadUrl(stored(asset)),
      chunkBytes: UPLOAD_CHUNK_BYTES,
    };
  }

  /** Every byte of an uploaded file, once all of it arrived (null before). */
  async uploadedBytes(asset: MediaAssetRow): Promise<Uint8Array | null> {
    const received = await this.storage.storedBytes(asset.providerRef);
    if (received !== asset.sizeBytes) return null;
    return this.storage.reader(asset.providerRef)(0, received);
  }

  /** A short-lived address to open a file. */
  async fileUrl(asset: MediaAssetRow): Promise<string> {
    return this.storage.fileUrl(stored(asset), FILE_URL_TTL_SECONDS);
  }

  /** Marks files as removed in the caller's transaction; returns their keys for `removeBytes`. */
  async releaseAssets(tx: Tx, ids: (string | null)[]): Promise<string[]> {
    return this.media.release(
      tx,
      ids.filter((id): id is string => !!id),
    );
  }

  async markReady(tx: Tx, id: string): Promise<MediaAssetRow> {
    const asset = await this.media.updateAsset(tx, id, { status: 'READY', readyAt: new Date() });
    await this.toScan(tx, asset);
    return asset;
  }

  async asset(tx: Tx, id: string | null): Promise<MediaAssetRow | undefined> {
    return id ? this.media.findAsset(tx, id) : undefined;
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

  private toScan(tx: Tx, asset: MediaAssetRow): Promise<void> {
    return this.scans.add(tx, {
      ref: asset.providerRef,
      workspaceId: asset.workspaceId,
      senderUserId: asset.createdByUserId,
      fileName: asset.fileName,
    });
  }

  private async usageIn(tx: Tx, workspaceId: string): Promise<StorageUsage> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    return {
      usedBytes: await this.media.usedBytes(tx, workspaceId),
      limitBytes: plan.limits.maxStorageGb * GiB,
    };
  }

  private async checkRoom(tx: Tx, workspaceId: string, bytes: number): Promise<void> {
    const usage = await this.usageIn(tx, workspaceId);
    if (usage.usedBytes + bytes > usage.limitBytes) {
      throw new AppError('STORAGE_LIMIT_REACHED', HttpStatus.CONFLICT, {
        extensions: { ...usage },
      });
    }
  }

  private async lockedLesson(tx: Tx, lessonId: string) {
    // Files belong to lessons; an exam's pictures are kept with its questions (M3.1).
    const lesson = await this.content.findLesson(tx, lessonId, 'LESSON');
    const course = lesson && (await this.content.lockCourse(tx, lesson.courseId));
    const teacher = actingTeacherId();
    if (
      !lesson ||
      !course ||
      (teacher && !(await this.content.isCourseTeacher(tx, course.id, teacher)))
    ) {
      throw new AppError('LESSON_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return lesson;
  }

  private async found(tx: Tx, mediaId: string): Promise<MediaAssetRow> {
    const asset = await this.media.findAsset(tx, mediaId);
    const teacher = actingTeacherId();
    if (!asset || (teacher && !(await this.media.teacherMayUse(tx, asset.id, teacher)))) {
      throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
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
