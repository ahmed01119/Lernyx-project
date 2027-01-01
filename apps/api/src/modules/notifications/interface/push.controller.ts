import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Put } from '@nestjs/common';
import { pushDeviceSchema } from '@edu/shared';
import type { z } from 'zod';
import { PushService } from '../application/push.service.js';

/** Notifications on the phone the app runs on (M11.3). */
@Controller('me/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get()
  state(): { data: { available: boolean } } {
    return { data: { available: this.push.available } };
  }

  /** On every start of the app: Firebase's id or the language may have changed. */
  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  async register(
    @Body({ schema: pushDeviceSchema }) body: z.output<typeof pushDeviceSchema>,
  ): Promise<void> {
    await this.push.register(body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(): Promise<void> {
    await this.push.remove();
  }
}
