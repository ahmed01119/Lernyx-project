import { Module } from '@nestjs/common';
import { HealthModule } from './modules/health/health.module.js';

// Root module. Business modules (identity, workspaces, content, …) are added here as milestones land.
@Module({
  imports: [HealthModule],
})
export class AppModule {}
