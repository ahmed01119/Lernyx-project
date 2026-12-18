import { HttpStatus, Injectable } from '@nestjs/common';
import type { LessonWatchStats, VideoSettings } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository } from '../infrastructure/learning.repository.js';

/**
 * The teacher's side of watching (M1.5b): the video watermark setting (D10, off by default) and
 * how many students opened and finished each lesson.
 */
@Injectable()
export class TeachingInsightsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly content: ContentRepository,
    private readonly learning: LearningRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async videoSettings(): Promise<VideoSettings> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const workspace = await this.learning.activeWorkspaceById(tx, workspaceId);
      return { watermark: workspace?.watermark ?? false };
    });
  }

  async saveVideoSettings(input: VideoSettings): Promise<VideoSettings> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const before = (await this.learning.activeWorkspaceById(tx, workspaceId))?.watermark ?? false;
      if (before !== input.watermark) {
        await this.learning.setWatermark(tx, workspaceId, input.watermark);
        await this.audit.record(tx, {
          action: 'workspace.settings.video',
          entityType: 'workspace',
          entityId: workspaceId,
          before: { watermark: before },
          after: { watermark: input.watermark },
        });
      }
      return { watermark: input.watermark };
    });
  }

  async watchStats(courseId: string): Promise<LessonWatchStats[]> {
    return this.database.transaction(async (tx) => {
      if (!(await this.content.findCourse(tx, courseId))) {
        throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      return this.learning.watchStats(tx, courseId);
    });
  }
}
