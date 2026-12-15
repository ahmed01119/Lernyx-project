import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';

// Root module. Business modules (identity, workspaces, content, …) are added here as milestones land.
@Module({
  imports: [ConfigModule, DatabaseModule, RedisModule, AdminModule, IdentityModule, HealthModule],
})
export class AppModule {}
