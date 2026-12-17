import { Module } from '@nestjs/common';
import { HealthController } from './interface/health.controller.js';
import { ReadinessController } from './interface/readiness.controller.js';

@Module({
  controllers: [HealthController, ReadinessController],
})
export class HealthModule {}
