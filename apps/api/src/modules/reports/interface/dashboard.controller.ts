import { Controller, Get, Header } from '@nestjs/common';
import type { WorkspaceDashboard } from '@edu/shared';
import { WorkspaceRoute } from '../../workspaces/interface/workspace-route.decorator.js';
import { DashboardService } from '../application/dashboard.service.js';

/**
 * The team's console home (M4.5b-1, D95): open to every member; each part is filled only for the
 * permissions the member holds.
 */
@Controller('workspace/dashboard')
@WorkspaceRoute()
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(): Promise<{ data: WorkspaceDashboard }> {
    return { data: await this.dashboard.dashboard() };
  }
}
