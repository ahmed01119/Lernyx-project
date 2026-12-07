import { Controller, Get } from '@nestjs/common';
import type { HealthResponse } from '@edu/shared';

// Liveness endpoint used by uptime checks and the load balancer.
// Database and Redis readiness checks are added once those connections exist (M0.2).
@Controller('health')
export class HealthController {
  @Get()
  check(): HealthResponse {
    return {
      data: {
        status: 'ok',
        version: process.env.APP_VERSION ?? 'dev',
        time: new Date().toISOString(),
      },
    };
  }
}
