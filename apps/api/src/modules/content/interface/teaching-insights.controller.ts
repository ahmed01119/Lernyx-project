import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { type LessonWatchStats, type VideoSettings, videoSettingsSchema } from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { TeachingInsightsService } from '../application/teaching-insights.service.js';

/** Video settings and lesson watch counts for the teacher's team (M1.5b). */
@Controller('workspace')
@WorkspaceRoute()
export class TeachingInsightsController {
  constructor(private readonly insights: TeachingInsightsService) {}

  @Get('video-settings')
  @RequirePermission('workspace.settings.view')
  async videoSettings(): Promise<{ data: VideoSettings }> {
    return { data: await this.insights.videoSettings() };
  }

  @Put('video-settings')
  @RequirePermission('workspace.settings.edit')
  async saveVideoSettings(
    @Body({ schema: videoSettingsSchema }) body: VideoSettings,
  ): Promise<{ data: VideoSettings }> {
    return { data: await this.insights.saveVideoSettings(body) };
  }

  @Get('courses/:id/watch-stats')
  @RequirePermission('content.course.view')
  async watchStats(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
  ): Promise<{ data: LessonWatchStats[] }> {
    return { data: await this.insights.watchStats(id) };
  }
}
