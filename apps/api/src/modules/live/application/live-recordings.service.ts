import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { LIVE_LIMITS, type LiveRecordingTicket, liveState } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { MediaService } from '../../content/application/media.service.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { MediaRepository } from '../../content/infrastructure/media.repository.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { LiveRepository } from '../infrastructure/live.repository.js';
import { LIVE_ROOMS, type LiveRooms, roomOf } from './live-rooms.port.js';
import { RecordingKeeper } from './recording-keeper.js';

/** A colleague's recording that has not grown for this long was left by a closed page. */
const STALE_MS = 3 * 60_000;

/**
 * Recording a live class from a host's browser (M7.3): the browser mixes what the class sees and
 * hears and sends it to the media storage while the class goes on. One recording at a time.
 */
@Injectable()
export class LiveRecordingsService {
  private readonly logger = new Logger(LiveRecordingsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: LiveRepository,
    private readonly items: OutlineItems,
    private readonly media: MediaService,
    private readonly files: MediaRepository,
    private readonly keeper: RecordingKeeper,
    private readonly audit: AuditLogWriter,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  async start(id: string): Promise<LiveRecordingTicket> {
    const { workspaceId, userId } = actingMember();
    const { recording, asset, maxBytes, dropped } = await this.database.transaction(async (tx) => {
      const found = await this.items.live(tx, id, true);
      const live = found && (await this.repo.find(tx, id));
      if (!live) throw new AppError('LIVE_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (liveState(live) !== 'LIVE') throw new AppError('LIVE_NOT_OPEN', HttpStatus.CONFLICT);
      const dropped: string[] = [];
      for (const open of await this.repo.openRecordings(tx, id, 10)) {
        // Their own earlier one was cut off with its page: keep what it has and go on.
        if (open.userId !== userId && Date.now() - open.grewAt.getTime() < STALE_MS) {
          throw new AppError('LIVE_RECORDING_ON', HttpStatus.CONFLICT);
        }
        dropped.push(...(await this.keeper.finish(tx, open.id)));
      }
      const { asset, maxBytes } = await this.media.newGrowingVideo(tx, {
        fileName: `${found.item.title}.mp4`,
        minBytes: LIVE_LIMITS.recordMinBytes,
      });
      const recording = await this.repo.insertRecording(tx, {
        workspaceId,
        lessonId: id,
        mediaAssetId: asset.id,
        userId,
      });
      await this.audit.record(tx, {
        action: 'live.recording.start',
        entityType: 'live_class',
        entityId: id,
      });
      return { recording, asset, maxBytes, dropped };
    });
    await this.keeper.forget(dropped);
    await this.mark(id, userId, true);
    return {
      id: recording.id,
      uploadUrl: await this.media.growingUploadUrl(asset, maxBytes),
      maxBytes,
    };
  }

  /** The browser sent the last part, during the class or after it ended. */
  async finish(id: string, recordingId: string, sizeBytes: number): Promise<void> {
    const dropped = await this.database.transaction(async (tx) => {
      const found = await this.items.live(tx, id, true);
      const recording = found && (await this.repo.lockRecording(tx, recordingId));
      if (recording?.lessonId !== id) {
        throw new AppError('LIVE_RECORDING_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const asset = await this.files.findAsset(tx, recording.mediaAssetId);
      const receivedBytes = asset ? await this.keeper.storedBytes(asset.providerRef) : 0;
      if (asset && receivedBytes < sizeBytes) {
        throw new AppError('UPLOAD_INCOMPLETE', HttpStatus.CONFLICT, {
          extensions: { receivedBytes },
        });
      }
      return this.keeper.finish(tx, recordingId);
    });
    await this.keeper.forget(dropped);
    await this.mark(id, actingMember().userId, false);
  }

  /** Tells the room. The recording does not depend on it, and the worker sets it again. */
  private async mark(id: string, userId: string, on: boolean): Promise<void> {
    await this.rooms.setRecording(roomOf(id), userId, on).catch((error: unknown) => {
      this.logger.warn(`Could not mark class ${id} as recorded: ${String(error)}`);
    });
  }
}
