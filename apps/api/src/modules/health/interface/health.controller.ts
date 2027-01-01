import { Controller, Get } from '@nestjs/common';
import { Public } from '../../../common/auth/public.decorator.js';
import type { HealthResponse } from '@edu/shared';

// Liveness endpoint used by uptime checks and the load balancer.
// Liveness only; readiness (database, Redis) is GET /health/ready.
@Public()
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
