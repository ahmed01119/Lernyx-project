import { HttpStatus, Injectable } from '@nestjs/common';
import type { LessonWatchStats, VideoSettings } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository, type WatchWorkspace } from '../infrastructure/learning.repository.js';

/**
 * The teacher's side of watching (M1.5b): the watermark (D10) and one-video-at-a-time
 * (SEC1) settings, both off by default, and how many students opened and finished each lesson.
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
      return settingsOf(await this.learning.activeWorkspaceById(tx, workspaceId));
    });
  }

  async saveVideoSettings(input: VideoSettings): Promise<VideoSettings> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const before = settingsOf(await this.learning.activeWorkspaceById(tx, workspaceId));
      if (before.watermark !== input.watermark || before.singleStream !== input.singleStream) {
        await this.learning.setVideoSettings(tx, workspaceId, input);
        await this.audit.record(tx, {
          action: 'workspace.settings.video',
          entityType: 'workspace',
          entityId: workspaceId,
          before,
          after: input,
        });
      }
      return input;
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

function settingsOf(workspace: WatchWorkspace | undefined): VideoSettings {
  return {
    watermark: workspace?.watermark ?? false,
    singleStream: workspace?.singleStream ?? false,
  };
}
