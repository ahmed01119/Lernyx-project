import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  createFaqSchema,
  type Faq,
  type FaqAi,
  faqAiSchema,
  faqListSchema,
  type FaqPage,
  type FaqPlace,
  type FaqRequests,
  type StudentFaq,
  studentFaqSchema,
  updateFaqSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { FaqService } from '../application/faq.service.js';
import { StudentFaqs } from '../application/student-faqs.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');

/** Common questions where the student stands (M10.1). */
@Controller('learn/t/:slug/faqs')
export class StudentFaqController {
  constructor(private readonly faqs: StudentFaqs) {}

  @Get()
  async list(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Query({ schema: studentFaqSchema }) query: z.output<typeof studentFaqSchema>,
  ): Promise<{ data: StudentFaq[] }> {
    return { data: await this.faqs.list(slug, query) };
  }
}

/** The team's common questions (M10.1, D119): the teacher and holders of `support.ticket.assign`. */
@Controller('workspace/faqs')
@WorkspaceRoute()
export class FaqController {
  constructor(private readonly faqs: FaqService) {}

  @Get()
  @RequirePermission('support.ticket.assign')
  async list(
    @Query({ schema: faqListSchema }) query: z.output<typeof faqListSchema>,
  ): Promise<FaqPage> {
    return this.faqs.list(query);
  }

  @Get('ai')
  @RequirePermission('support.ticket.assign')
  async ai(): Promise<{ data: FaqAi }> {
    return { data: await this.faqs.ai() };
  }

  /** The owner only. */
  @Put('ai')
  @RequirePermission('support.ticket.assign')
  async setAi(
    @Body({ schema: faqAiSchema }) body: z.output<typeof faqAiSchema>,
  ): Promise<{ data: FaqAi }> {
    return { data: await this.faqs.setAi(body.enabled) };
  }

  @Get('courses')
  @RequirePermission('support.ticket.assign')
  async courses(): Promise<{ data: { id: string; title: string }[] }> {
    return { data: await this.faqs.courses() };
  }

  @Get('places/:courseId')
  @RequirePermission('support.ticket.assign')
  async places(
    @Param('courseId', { schema: idSchema }) courseId: string,
  ): Promise<{ data: FaqPlace[] }> {
    return { data: await this.faqs.places(courseId) };
  }

  @Post()
  @RequirePermission('support.ticket.assign')
  async create(
    @Body({ schema: createFaqSchema }) body: z.output<typeof createFaqSchema>,
  ): Promise<{ data: Faq }> {
    return { data: await this.faqs.create(body) };
  }

  @Patch(':id')
  @RequirePermission('support.ticket.assign')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateFaqSchema }) body: z.output<typeof updateFaqSchema>,
  ): Promise<{ data: Faq }> {
    return { data: await this.faqs.update(id, body) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('support.ticket.assign')
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.faqs.remove(id);
  }

  /** The help requests a draft came from. */
  @Get(':id/requests')
  @RequirePermission('support.ticket.view')
  async requests(@Param('id', { schema: idSchema }) id: string): Promise<{ data: FaqRequests }> {
    return { data: await this.faqs.requests(id) };
  }
}
