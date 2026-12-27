import { Controller, Get, Header } from '@nestjs/common';
import type { ComingUpItem } from '@edu/shared';
import { ComingUpService } from '../application/coming-up.service.js';

/** The signed-in student's "coming up" card, across teachers (M4.5b-2). */
@Controller('learn')
export class ComingUpController {
  constructor(private readonly comingUp: ComingUpService) {}

  @Get('coming-up')
  @Header('Cache-Control', 'no-store')
  async mine(): Promise<{ data: ComingUpItem[] }> {
    return { data: await this.comingUp.mine() };
  }
}
