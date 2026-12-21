import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { type BookReading, readingPositionSchema } from '@edu/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { BookReaderService } from '../application/book-reader.service.js';
import { idSchema, slugSchema } from './learn.controller.js';

const pageSchema = z.coerce.number('INVALID').int('INVALID').min(1, 'INVALID').max(100_000);
const fileSchema = z.object({ file: idSchema });

/** Reading a held book (M2.4b), for signed-in students, and as a preview for the teacher's team. */
@Controller('learn/t/:slug/books/:id')
export class BookReaderController {
  constructor(private readonly reader: BookReaderService) {}

  @Get('read')
  async open(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: BookReading }> {
    return { data: await this.reader.open(slug, id) };
  }

  /** One page, as a PDF of its own. */
  @Get('pages/:number')
  async page(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Param('number', { schema: pageSchema }) number: number,
    @Query({ schema: fileSchema }) query: z.output<typeof fileSchema>,
    @Res() res: Response,
  ): Promise<void> {
    const bytes = await this.reader.page(slug, id, number, query.file);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', bytes.length);
    // It may carry the reader's name, and access can end: never kept by the browser or a proxy.
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(bytes);
  }

  @Put('position')
  @HttpCode(HttpStatus.NO_CONTENT)
  async position(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: readingPositionSchema }) body: z.output<typeof readingPositionSchema>,
  ): Promise<void> {
    await this.reader.stopAt(slug, id, body.page);
  }
}
