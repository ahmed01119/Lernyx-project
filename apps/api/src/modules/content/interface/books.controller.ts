import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import {
  type BookDetail,
  type BookSummary,
  bookVersionSchema,
  completeBookFileSchema,
  createBookSchema,
  createUploadSchema,
  PHOTO_MAX_BYTES,
  type UploadTicket,
  updateBookSchema,
} from '@edu/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import { readLimited } from '../../public-page/interface/public-page.controller.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { BooksService } from '../application/books.service.js';

const idSchema = z.uuid('INVALID');
const numberSchema = z.coerce.number().int().min(1);
const partSchema = z.object({ part: z.enum(['file', 'sample'], 'INVALID').default('file') });

/**
 * The teacher's books (M1.6a). Seeing them needs `content.book.view`; everything else
 * `content.book.manage`. Changes drop the cached public page, where published books show (M1.6b).
 */
@Controller('workspace/books')
@WorkspaceRoute()
@UseInterceptors(ForgetPublicPage)
export class BooksController {
  constructor(private readonly books: BooksService) {}

  @Get()
  @RequirePermission('content.book.view')
  async list(): Promise<{ data: BookSummary[] }> {
    return { data: await this.books.list() };
  }

  @Post()
  @RequirePermission('content.book.manage')
  @RequireActivePlan()
  async create(
    @Body({ schema: createBookSchema }) body: z.output<typeof createBookSchema>,
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.create(body) };
  }

  @Get(':id')
  @RequirePermission('content.book.view')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BookDetail }> {
    return { data: await this.books.get(id) };
  }

  @Put(':id')
  @RequirePermission('content.book.manage')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateBookSchema }) body: z.output<typeof updateBookSchema>,
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.update(id, body) };
  }

  @Delete(':id')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.books.remove(id);
  }

  @Post(':id/publish')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.OK)
  async publish(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bookVersionSchema }) body: { version: number },
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.publish(id, body.version) };
  }

  @Post(':id/unpublish')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.OK)
  async unpublish(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bookVersionSchema }) body: { version: number },
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.unpublish(id, body.version) };
  }

  @Post(':id/archive')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.OK)
  async archive(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bookVersionSchema }) body: { version: number },
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.archive(id, body.version) };
  }

  /** Opens the upload of the book's PDF (the same chunked upload as lesson files). */
  @Post(':id/file')
  @RequirePermission('content.book.manage')
  @RequireActivePlan()
  async startFile(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: createUploadSchema }) body: z.output<typeof createUploadSchema>,
  ): Promise<{ data: UploadTicket }> {
    if (body.kind !== 'DOCUMENT') {
      throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
        errors: [{ field: 'kind', code: 'INVALID' }],
      });
    }
    return {
      data: await this.books.startFile(id, { fileName: body.fileName, sizeBytes: body.sizeBytes }),
    };
  }

  @Post(':id/file/:mediaId/complete')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.OK)
  async completeFile(
    @Param('id', { schema: idSchema }) id: string,
    @Param('mediaId', { schema: idSchema }) mediaId: string,
    @Body({ schema: completeBookFileSchema }) body: z.output<typeof completeBookFileSchema>,
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.completeFile(id, mediaId, body.edition) };
  }

  /** Gives the edition on show to those who hold an older one (M9.2). */
  @Post(':id/editions/give')
  @RequirePermission('content.book.manage')
  @HttpCode(HttpStatus.OK)
  async giveEdition(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bookVersionSchema }) body: { version: number },
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.giveEdition(id, body.version) };
  }

  /** An older edition some students still read, for the team to look at (M9.2). */
  @Get(':id/editions/:number/file-url')
  @RequirePermission('content.book.view')
  async editionUrl(
    @Param('id', { schema: idSchema }) id: string,
    @Param('number', { schema: numberSchema }) number: number,
  ): Promise<{ data: { url: string } }> {
    return { data: await this.books.editionUrl(id, number) };
  }

  /** The full book or its sample, for the team to look at. */
  @Get(':id/file-url')
  @RequirePermission('content.book.view')
  async fileUrl(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: partSchema }) query: z.output<typeof partSchema>,
  ): Promise<{ data: { url: string } }> {
    return { data: await this.books.fileUrl(id, query.part) };
  }

  /** The cover's bytes as the request body (`image/jpeg`, `image/png` or `image/webp`). */
  @Put(':id/cover')
  @RequirePermission('content.book.manage')
  async setCover(
    @Param('id', { schema: idSchema }) id: string,
    @Req() req: Request,
  ): Promise<{ data: BookDetail }> {
    return { data: await this.books.setCover(id, await readLimited(req, PHOTO_MAX_BYTES)) };
  }

  @Delete(':id/cover')
  @RequirePermission('content.book.manage')
  async clearCover(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BookDetail }> {
    return { data: await this.books.clearCover(id) };
  }
}
