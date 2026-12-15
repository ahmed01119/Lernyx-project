import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { adminTotpSchema, type AdminSession } from '@edu/shared';
import type { z } from 'zod';
import { requestContext } from '../../../common/request-context/request-context.js';
import { AdminAuthService } from '../application/admin-auth.service.js';

function current(): { userId: string; sessionId: string } {
  // AuthGuard guarantees both on every non-public endpoint.
  const context = requestContext.get()!;
  return { userId: context.userId!, sessionId: context.sessionId! };
}

/** Super Admin second factor for the current session. */
@Controller('admin/session')
export class AdminSessionController {
  constructor(private readonly adminAuth: AdminAuthService) {}

  @Get()
  async status(): Promise<{ data: AdminSession }> {
    const { userId, sessionId } = current();
    return { data: await this.adminAuth.session(userId, sessionId) };
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verify(
    @Body({ schema: adminTotpSchema }) body: z.output<typeof adminTotpSchema>,
  ): Promise<{ data: AdminSession }> {
    const { userId, sessionId } = current();
    return { data: await this.adminAuth.verify(userId, sessionId, body.code) };
  }
}
