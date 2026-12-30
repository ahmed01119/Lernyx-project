import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  type ChildPage,
  type ChildWeek,
  type FamilyPerson,
  type MyParents,
  type ParentCode,
  parentCodeSchema,
} from '@edu/shared';
import { z } from 'zod';
import { ChildPageService } from '../application/child-page.service.js';
import { ChildWeekService } from '../application/child-week.service.js';
import { FamilyService } from '../application/family.service.js';

const idSchema = z.uuid('INVALID');
const daySchema = z.iso.date({ error: 'INVALID' });

/** Parents and children (M6.1, D107), for any signed-in account. */
@Controller('family')
export class FamilyController {
  constructor(
    private readonly family: FamilyService,
    private readonly pages: ChildPageService,
    private readonly weeks: ChildWeekService,
  ) {}

  @Get('parents')
  @Header('Cache-Control', 'no-store')
  async parents(): Promise<{ data: MyParents }> {
    return { data: await this.family.parents() };
  }

  @Post('parents/code')
  @Header('Cache-Control', 'no-store')
  async makeCode(): Promise<{ data: ParentCode }> {
    return { data: await this.family.makeCode() };
  }

  @Delete('parents/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeParent(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.family.removeParent(id);
  }

  @Get('children')
  @Header('Cache-Control', 'no-store')
  async children(): Promise<{ data: FamilyPerson[] }> {
    return { data: await this.family.children() };
  }

  @Post('children')
  async addChild(
    @Body({ schema: parentCodeSchema }) body: z.output<typeof parentCodeSchema>,
  ): Promise<{ data: FamilyPerson }> {
    return { data: await this.family.addChild(body.code) };
  }

  @Get('children/:id')
  @Header('Cache-Control', 'no-store')
  async child(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ChildPage }> {
    return { data: await this.pages.page(id) };
  }

  /** `from`: the week's Saturday. */
  @Get('children/:id/weeks/:from')
  @Header('Cache-Control', 'no-store')
  async week(
    @Param('id', { schema: idSchema }) id: string,
    @Param('from', { schema: daySchema }) from: string,
  ): Promise<{ data: ChildWeek }> {
    return { data: await this.weeks.week(id, from) };
  }

  @Delete('children/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeChild(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.family.removeChild(id);
  }
}
