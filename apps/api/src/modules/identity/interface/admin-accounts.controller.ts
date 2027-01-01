import { Body, Controller, Delete, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { type AdminAccount, adminAccountSchema } from '@edu/shared';
import { z } from 'zod';
import { AdminAccountsService } from '../application/admin-accounts.service.js';
import { AdminRoute } from './admin.guard.js';

/** Accounts and their devices, for the Super Admin (D20). */
@Controller('admin/accounts')
@AdminRoute()
export class AdminAccountsController {
  constructor(private readonly accounts: AdminAccountsService) {}

  /** Not a GET: the email or number would stay in the address, and so in logs. */
  @Post('find')
  @HttpCode(HttpStatus.OK)
  async find(
    @Body({ schema: adminAccountSchema }) body: z.output<typeof adminAccountSchema>,
  ): Promise<{ data: AdminAccount }> {
    return { data: await this.accounts.find(body.identifier) };
  }

  @Delete(':id/devices/:deviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeDevice(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
    @Param('deviceId', { schema: z.uuid('INVALID') }) deviceId: string,
  ): Promise<void> {
    await this.accounts.removeDevice(id, deviceId);
  }
}
