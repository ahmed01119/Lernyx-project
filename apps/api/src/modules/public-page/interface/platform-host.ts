import { Controller, Get, Injectable, type NestMiddleware, Query } from '@nestjs/common';
import { type PlatformHost, platformHostQuerySchema } from '@edu/shared';
import type { NextFunction, Request, Response } from 'express';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { PlatformHostsService } from '../application/platform-hosts.service.js';

/** Every page load asks once, from the web server and from the browser. */
const HOST_READS: RateLimit = { name: 'platform-host-ip', limit: 600, windowSeconds: 60 };

/** What a host name is (M2.5b), for the web app before it draws anything. */
@Controller('public/platform')
@Public()
export class PlatformHostController {
  constructor(
    private readonly hosts: PlatformHostsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get()
  async resolve(
    @Query({ schema: platformHostQuerySchema }) query: { host: string },
  ): Promise<{ data: PlatformHost }> {
    await this.limiter.hit(HOST_READS, requestContext.get()?.ip ?? 'unknown');
    return { data: await this.hosts.resolve(query.host) };
  }
}

/**
 * Notes which teacher's platform an API call came through. The browser calls the API on the
 * platform's own host (one origin per site), so the Host header names it. Only the student's own
 * lists narrow by it; nothing else depends on it.
 */
@Injectable()
export class PlatformHostMiddleware implements NestMiddleware {
  constructor(private readonly hosts: PlatformHostsService) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    const context = requestContext.get();
    const host = req.headers.host;
    if (context && host && this.hosts.addressOf(host)) {
      const answer = await this.hosts.resolve(host).catch(() => null);
      if (answer?.kind === 'PLATFORM') {
        context.platform = { workspaceId: answer.platform.workspaceId, name: answer.platform.name };
      }
    }
    next();
  }
}
