import { Inject, Injectable, Logger } from '@nestjs/common';
import { LIVE_LIMITS, type LiveRecording, MEDIA_PER_LESSON } from '@edu/shared';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MEDIA_STORAGE, type MediaStorage } from '../../content/application/media-storage.port.js';
import { matchesKind, videoDurationSeconds } from '../../content/domain/file-format.js';
import { ContentRepository } from '../../content/infrastructure/content.repository.js';
import type { LessonRow } from '../../content/infrastructure/content.schema.js';
import { MediaRepository } from '../../content/infrastructure/media.repository.js';
import { LiveRepository } from '../infrastructure/live.repository.js';
import type { LiveRow, RecordingRow } from '../infrastructure/live.schema.js';
import { LIVE_ROOMS, type LiveRooms, roomOf } from './live-rooms.port.js';

const PER_RUN = 200;
const TITLE_MAX = 120;

/**
 * Turns what a host's browser recorded into a video of the course (M7.3), in the API when the
 * browser says it is done, and in the worker when it never does (its page was closed). The parts
 * sent up to then play on their own, so a recording cut short is kept, not lost.
 */
@Injectable()
export class RecordingKeeper {
  private readonly logger = new Logger(RecordingKeeper.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: LiveRepository,
    private readonly content: ContentRepository,
    private readonly media: MediaRepository,
    private readonly audit: AuditLogWriter,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  storedBytes(ref: string): Promise<number> {
    return this.storage.storedBytes(ref);
  }

  /**
   * Finishes a recording, in the caller's transaction and workspace. Returns storage keys to pass
   * to `forget` after the commit: a recording with nothing to play is dropped. Called again after
   * the worker gave up on a slow connection, it takes in what arrived since.
   */
  async finish(tx: Tx, recordingId: string): Promise<string[]> {
    const known = await this.repo.lockRecording(tx, recordingId);
    const asset = known && (await this.media.findAsset(tx, known.mediaAssetId));
    if (!known || !asset) return [];
    const bytes = await this.storage.storedBytes(asset.providerRef);
    if (known.finishedAt && bytes <= asset.sizeBytes) return [];
    const read = this.storage.reader(asset.providerRef);
    const playable = bytes > 0 && matchesKind('VIDEO', await read(0, 1024));
    const durationSeconds = playable ? await videoDurationSeconds(read, bytes) : null;
    if (!known.finishedAt) {
      await this.repo.updateRecording(tx, known.id, { finishedAt: new Date() });
      const live = known.lessonId ? await this.repo.find(tx, known.lessonId) : undefined;
      if (!live || !durationSeconds) return this.media.release(tx, [asset.id]);
      const lesson = await this.lessonFor(tx, live);
      if (!lesson) return this.media.release(tx, [asset.id]);
      await this.media.link(tx, {
        workspaceId: live.workspaceId,
        lessonId: lesson.id,
        mediaAssetId: asset.id,
      });
      await this.content.touchCourse(tx, lesson.courseId);
      await this.audit.record(tx, {
        action: 'live.recording.save',
        entityType: 'live_class',
        entityId: live.lessonId,
        after: { lessonId: lesson.id, sizeBytes: bytes, durationSeconds },
      });
    }
    await this.media.updateAsset(tx, asset.id, {
      status: 'READY',
      sizeBytes: bytes,
      durationSeconds,
      readyAt: asset.readyAt ?? new Date(),
    });
    return [];
  }

  /** Deletes stored bytes; a failure is logged, the rows are already gone. */
  async forget(refs: string[]): Promise<void> {
    for (const ref of refs) {
      await this.storage.remove(ref).catch((error: unknown) => {
        this.logger.warn(`Could not delete recording ${ref}: ${String(error)}`);
      });
    }
  }

  /** The class's recording as its page shows it. */
  async info(tx: Tx, live: LiveRow): Promise<LiveRecording | null> {
    const lesson =
      live.recordingLessonId && (await this.content.findLesson(tx, live.recordingLessonId));
    if (!lesson) return null;
    const videos = (await this.media.forLessons(tx, [lesson.id]))
      .map((m) => m.asset)
      .filter((a) => a.kind === 'VIDEO' && a.status === 'READY');
    return {
      lessonId: lesson.id,
      title: lesson.title,
      parts: videos.length,
      durationSeconds: videos.reduce((sum, v) => sum + (v.durationSeconds ?? 0), 0),
      hidden: lesson.visibility === 'HIDDEN',
    };
  }

  /**
   * Run by the worker every minute: counts what has arrived against the plan's storage, keeps the
   * room's "recording" mark on, and finishes recordings that stopped growing.
   */
  async sweep(now: Date): Promise<number> {
    const open = await this.database.transaction(
      (tx) => this.repo.openRecordings(tx, null, PER_RUN),
      { platformAdmin: true },
    );
    let finished = 0;
    for (const recording of open) {
      try {
        if (await this.lookAt(recording, now)) finished++;
      } catch (error) {
        this.logger.warn(`Could not look at recording ${recording.id}: ${String(error)}`);
      }
    }
    return finished;
  }

  private async lookAt(recording: RecordingRow, now: Date): Promise<boolean> {
    const idle = now.getTime() - recording.grewAt.getTime();
    const outcome = await this.database.transaction(
      async (tx) => {
        await setWorkspaceScope(tx, recording.workspaceId);
        const asset = await this.media.findAsset(tx, recording.mediaAssetId);
        const bytes = asset ? await this.storage.storedBytes(asset.providerRef) : 0;
        if (asset && bytes > asset.sizeBytes) {
          await this.media.updateAsset(tx, asset.id, { sizeBytes: bytes });
          await this.repo.updateRecording(tx, recording.id, { grewAt: now });
          return 'growing' as const;
        }
        if (idle < LIVE_LIMITS.recordIdleMinutes * 60_000) return 'waiting' as const;
        await this.lockCourseOf(tx, recording);
        return this.finish(tx, recording.id);
      },
      { platformAdmin: true },
    );
    if (outcome === 'growing' && recording.lessonId && this.rooms.ready) {
      // A host who lost the connection and came back lost the mark with it.
      await this.rooms.setRecording(roomOf(recording.lessonId), recording.userId, true);
    }
    if (typeof outcome === 'string') return false;
    await this.forget(outcome);
    return true;
  }

  /** The course first, then the recording: the order every outline edit takes its locks in. */
  private async lockCourseOf(tx: Tx, recording: RecordingRow): Promise<void> {
    const item = recording.lessonId && (await this.content.findLesson(tx, recording.lessonId));
    if (item) await this.content.lockCourse(tx, item.courseId);
  }

  /** The lesson the class's recordings go to: made, hidden, right after the class the first time. */
  private async lessonFor(tx: Tx, live: LiveRow): Promise<LessonRow | undefined> {
    const known =
      live.recordingLessonId && (await this.content.findLesson(tx, live.recordingLessonId));
    if (known && (await this.media.countForLesson(tx, known.id)) < MEDIA_PER_LESSON) return known;
    const item = await this.content.findLesson(tx, live.lessonId);
    if (!item) return undefined;
    await this.content.makeRoomAfter(tx, item.unitId, item.position);
    const made = await this.content.insertLesson(tx, {
      workspaceId: item.workspaceId,
      courseId: item.courseId,
      unitId: item.unitId,
      kind: 'LESSON',
      title: `تسجيل: ${item.title}`.slice(0, TITLE_MAX),
      position: item.position + 1,
    });
    const hidden = await this.content.updateLesson(tx, made.id, { visibility: 'HIDDEN' });
    await this.repo.update(tx, live.lessonId, { recordingLessonId: made.id });
    return hidden;
  }
}
