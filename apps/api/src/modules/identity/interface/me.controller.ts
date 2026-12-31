import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  type AccountClosure,
  addIdentifierRequestSchema,
  closeAccountRequestSchema,
  confirmIdentifierRequestSchema,
  type CurrentUser,
  type DeviceSummary,
  type OtpChallenge,
} from '@edu/shared';
import type { z } from 'zod';
import { requestContext } from '../../../common/request-context/request-context.js';
import { AuthService } from '../application/auth.service.js';

function currentUserId(): string {
  // AuthGuard guarantees a signed-in user on every non-public endpoint.
  return requestContext.get()!.userId!;
}

/** The signed-in user's own account. */
@Controller('me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  async me(): Promise<{ data: CurrentUser }> {
    return { data: await this.auth.currentUser(currentUserId()) };
  }

  /** Read-only for the user: removal is done by the teacher or Super Admin (D20, D63). */
  @Get('devices')
  async devices(): Promise<{ data: DeviceSummary[] }> {
    return { data: await this.auth.devices(currentUserId(), requestContext.get()?.sessionId) };
  }

  /** Closes the account (M11.2). Not a DELETE: it carries the password, and can be undone. */
  @Post('closure')
  @HttpCode(HttpStatus.OK)
  async close(
    @Body({ schema: closeAccountRequestSchema }) body: z.output<typeof closeAccountRequestSchema>,
  ): Promise<{ data: AccountClosure }> {
    return { data: await this.auth.close(currentUserId(), body.password) };
  }

  @Post('identifiers')
  @HttpCode(HttpStatus.OK)
  async addIdentifier(
    @Body({ schema: addIdentifierRequestSchema }) body: z.output<typeof addIdentifierRequestSchema>,
  ): Promise<{ data: OtpChallenge }> {
    return { data: await this.auth.addIdentifier(currentUserId(), body.identifier) };
  }

  @Post('identifiers/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmIdentifier(
    @Body({ schema: confirmIdentifierRequestSchema })
    body: z.output<typeof confirmIdentifierRequestSchema>,
  ): Promise<{ data: CurrentUser }> {
    return { data: await this.auth.confirmIdentifier(currentUserId(), body) };
  }
}
