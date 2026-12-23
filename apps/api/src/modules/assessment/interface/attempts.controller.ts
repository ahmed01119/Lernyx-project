import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import {
  type AttemptResult,
  type AttemptView,
  saveAnswersSchema,
  type StudentExam,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema, slugSchema } from '../../content/interface/learn.controller.js';
import { AttemptsService } from '../application/attempts.service.js';

/**
 * Taking a teacher's exams (M3.2), for any signed-in user: like lessons, the teacher's address
 * names the workspace. Free exams are open to every account; others need the course.
 */
@Controller('learn/t/:slug')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Get('exams/:id')
  async exam(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: StudentExam }> {
    return { data: await this.attempts.exam(slug, id) };
  }

  /** Starts an attempt, or returns the one going on. */
  @Post('exams/:id/attempts')
  @HttpCode(HttpStatus.OK)
  async start(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AttemptView }> {
    return { data: await this.attempts.start(slug, id) };
  }

  @Get('attempts/:id')
  async attempt(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AttemptView }> {
    return { data: await this.attempts.attempt(slug, id) };
  }

  @Put('attempts/:id/answers')
  async save(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: saveAnswersSchema }) body: z.output<typeof saveAnswersSchema>,
  ): Promise<{ data: { savedAt: string } }> {
    return { data: await this.attempts.save(slug, id, body) };
  }

  @Post('attempts/:id/away')
  @HttpCode(HttpStatus.NO_CONTENT)
  async away(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<void> {
    await this.attempts.away(slug, id);
  }

  @Post('attempts/:id/submit')
  @HttpCode(HttpStatus.OK)
  async submit(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AttemptResult }> {
    return { data: await this.attempts.submit(slug, id) };
  }

  /** Shows the right answers on request (D90); the exam is then taken no more. */
  @Post('attempts/:id/answers-request')
  @HttpCode(HttpStatus.OK)
  async requestAnswers(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AttemptResult }> {
    return { data: await this.attempts.requestAnswers(slug, id) };
  }

  @Get('attempts/:id/result')
  async result(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AttemptResult }> {
    return { data: await this.attempts.result(slug, id) };
  }
}
