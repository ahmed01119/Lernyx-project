import { Body, Controller, Get, Header, Param, Post, StreamableFile } from '@nestjs/common';
import { type MyDataLink, myDataRequestSchema } from '@edu/shared';
import type { z } from 'zod';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { MyDataService } from '../application/my-data.service.js';

@Controller('me/data')
export class MyDataController {
  constructor(private readonly data: MyDataService) {}

  @Post()
  async link(
    @Body({ schema: myDataRequestSchema }) body: z.output<typeof myDataRequestSchema>,
  ): Promise<{ data: MyDataLink }> {
    return { data: await this.data.link(requestContext.get()!.userId!, body.password) };
  }

  /** The secret in the address is the permission: no session where the file is opened. */
  @Public()
  @Get(':token')
  @Header('Cache-Control', 'private, no-store')
  async file(@Param('token') token: string): Promise<StreamableFile> {
    const { name, html } = await this.data.file(token);
    return new StreamableFile(Buffer.from(html), {
      type: 'text/html; charset=utf-8',
      disposition: `attachment; filename="${name}"`,
    });
  }
}
