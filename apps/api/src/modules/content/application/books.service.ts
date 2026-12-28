import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type BookDetail,
  type BookSummary,
  BOOKS_PER_WORKSPACE,
  type createBookSchema,
  detectPhotoType,
  PHOTO_MAX_BYTES,
  type UploadTicket,
  type updateBookSchema,
} from '@edu/shared';
import type { PDFDocument } from 'pdf-lib';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { actingTeacherId } from './teacher-scope.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { openPdf, samplePdf } from '../domain/pdf-book.js';
import { type BookChange, BookRepository } from '../infrastructure/book.repository.js';
import type { BookRow } from '../infrastructure/book.schema.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { BookPagesService } from './book-pages.service.js';
import { MediaService } from './media.service.js';

type CreateBook = z.output<typeof createBookSchema>;
type UpdateBook = z.output<typeof updateBookSchema>;

/**
 * Books (M1.6a): a PDF with a cover and free sample pages, shown on the teacher's page once
 * published (M1.6b). The server reads the PDF's pages and cuts the sample from it, so the full
 * file never has to leave the team. A new file replaces the old one (versions are M9).
 */
@Injectable()
export class BooksService {
  private readonly logger = new Logger(BooksService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BookRepository,
    private readonly media: MediaService,
    private readonly taxonomy: TaxonomyRepository,
    private readonly audit: AuditLogWriter,
    private readonly holdings: AccessLookup,
    private readonly pages: BookPagesService,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  async list(): Promise<BookSummary[]> {
    return this.database.transaction(async (tx) =>
      (await this.repo.list(tx, BOOKS_PER_WORKSPACE, actingTeacherId())).map((b) =>
        this.summary(b),
      ),
    );
  }

  async get(id: string): Promise<BookDetail> {
    return this.database.transaction(async (tx) => this.detail(tx, await this.found(tx, id)));
  }

  async create(input: CreateBook): Promise<BookDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      if ((await this.repo.count(tx)) >= BOOKS_PER_WORKSPACE) {
        throw new AppError('BOOKS_LIMIT_REACHED', HttpStatus.CONFLICT, {
          extensions: { limit: BOOKS_PER_WORKSPACE },
        });
      }
      await this.checkGradeAndSubject(tx, input.gradeLevelId, input.subjectId);
      const book = await this.repo.insert(tx, {
        workspaceId: actor.workspaceId,
        title: input.title,
        description: input.description || null,
        gradeLevelId: input.gradeLevelId,
        subjectId: input.subjectId,
        createdByUserId: actor.userId,
      });
      await this.audit.record(tx, {
        action: 'content.book.create',
        entityType: 'book',
        entityId: book.id,
        after: { title: book.title },
      });
      return this.detail(tx, book);
    });
  }

  async update(id: string, input: UpdateBook): Promise<BookDetail> {
    const actor = actingMember();
    const writes: (() => Promise<void>)[] = [];
    let dropped: string[] = [];
    const detail = await this.database.transaction(async (tx) => {
      const book = await this.locked(tx, id, input.version);
      const gradeLevelId = input.gradeLevelId ?? book.gradeLevelId;
      const subjectId = input.subjectId ?? book.subjectId;
      if (input.gradeLevelId || input.subjectId) {
        await this.checkGradeAndSubject(tx, gradeLevelId, subjectId);
      }
      if (input.courseIds) {
        if ((await this.repo.liveCourseCount(tx, input.courseIds)) !== input.courseIds.length) {
          throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
            errors: [{ field: 'courseIds', code: 'INVALID' }],
          });
        }
        await this.repo.setCourses(tx, actor.workspaceId, book.id, input.courseIds);
      }
      const change: BookChange = {
        title: input.title ?? book.title,
        description: input.description === undefined ? book.description : input.description || null,
        gradeLevelId,
        subjectId,
        alsoPrinted: input.alsoPrinted ?? book.alsoPrinted,
        version: book.version + 1,
      };
      if (input.samplePages !== undefined && input.samplePages !== book.samplePages) {
        change.samplePages = input.samplePages;
        // A new number of sample pages: cut them again from the ready file.
        const file = await this.media.asset(tx, book.fileAssetId);
        const resample = await this.cutSample(tx, book, file, input.samplePages);
        change.sampleAssetId = resample.sampleId;
        if (resample.write) writes.push(resample.write);
        dropped = await this.media.releaseAssets(tx, [book.sampleAssetId]);
      }
      const saved = await this.repo.update(tx, book.id, change);
      await this.audit.record(tx, {
        action: 'content.book.update',
        entityType: 'book',
        entityId: book.id,
        before: editable(book),
        after: { ...editable(saved), courseIds: input.courseIds },
      });
      return this.detail(tx, saved);
    });
    await this.afterCommit(writes, dropped);
    return detail;
  }

  async publish(id: string, version: number): Promise<BookDetail> {
    return this.changeStatus(id, version, 'content.book.publish', (book) => {
      if (book.status === 'PUBLISHED') throw statusConflict(book.status);
      if (!book.fileAssetId) throw new AppError('BOOK_NO_FILE', HttpStatus.CONFLICT);
      return { status: 'PUBLISHED', publishedAt: new Date() };
    });
  }

  /** Back to draft. A book someone holds is archived instead (M2.1b), so its buyers keep it. */
  async unpublish(id: string, version: number): Promise<BookDetail> {
    return this.changeStatus(
      id,
      version,
      'content.book.unpublish',
      (book) => {
        if (book.status === 'DRAFT') throw statusConflict(book.status);
        return { status: 'DRAFT', publishedAt: null };
      },
      (tx, book) => this.refuseIfHeld(tx, book.id),
    );
  }

  async archive(id: string, version: number): Promise<BookDetail> {
    return this.changeStatus(id, version, 'content.book.archive', (book) => {
      if (book.status !== 'PUBLISHED') throw statusConflict(book.status);
      return { status: 'ARCHIVED' };
    });
  }

  /** Removes the book; its files go with it (the row stays for the audit trail). */
  async remove(id: string): Promise<void> {
    let cover: string | null = null;
    const refs = await this.database.transaction(async (tx) => {
      const book = await this.repo.lock(tx, id);
      if (!book) throw notFound();
      await this.refuseIfHeld(tx, book.id);
      await this.refuseIfCodesOpen(tx, book.id);
      cover = book.coverRef;
      await this.repo.update(tx, book.id, {
        deletedAt: new Date(),
        fileAssetId: null,
        sampleAssetId: null,
        uploadAssetId: null,
        status: 'DRAFT',
        publishedAt: null,
        coverRef: null,
      });
      await this.audit.record(tx, {
        action: 'content.book.delete',
        entityType: 'book',
        entityId: book.id,
        before: { title: book.title, status: book.status },
      });
      return this.media.releaseAssets(tx, [
        book.fileAssetId,
        book.sampleAssetId,
        book.uploadAssetId,
      ]);
    });
    await this.afterCommit([], refs);
    if (cover) await this.removeCover(cover);
  }

  // ---- The PDF ----

  /** Opens the upload of a new PDF; the current one stays until the new one is checked. */
  async startFile(
    id: string,
    input: { fileName: string; sizeBytes: number },
  ): Promise<UploadTicket> {
    let dropped: string[] = [];
    const asset = await this.database.transaction(async (tx) => {
      const book = await this.repo.lock(tx, id);
      if (!book) throw notFound();
      // An earlier upload that never finished gives way.
      dropped = await this.media.releaseAssets(tx, [book.uploadAssetId]);
      const row = await this.media.newUpload(tx, { kind: 'DOCUMENT', ...input });
      await this.repo.update(tx, book.id, { uploadAssetId: row.id });
      return row;
    });
    await this.afterCommit([], dropped);
    return this.media.ticketFor(asset);
  }

  /** After the last chunk: reads the pages, cuts the sample, and puts the new file in place. */
  async completeFile(id: string, mediaId: string): Promise<BookDetail> {
    const writes: (() => Promise<void>)[] = [];
    let dropped: string[] = [];
    let refused: string | null = null;
    let cut: { file: MediaAssetRow; doc: PDFDocument } | null = null as {
      file: MediaAssetRow;
      doc: PDFDocument;
    } | null;
    const detail = await this.database.transaction(async (tx) => {
      const book = await this.repo.lock(tx, id);
      if (!book) throw notFound();
      const upload =
        book.uploadAssetId === mediaId ? await this.media.asset(tx, mediaId) : undefined;
      if (!upload) throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
      const bytes = await this.media.uploadedBytes(upload);
      if (!bytes) throw new AppError('UPLOAD_INCOMPLETE', HttpStatus.CONFLICT);
      const pdf = await openPdf(bytes);
      if (!pdf.ok) {
        // Not kept: the teacher picks another file.
        refused = pdf.reason;
        dropped = await this.media.releaseAssets(tx, [upload.id]);
        await this.repo.update(tx, book.id, { uploadAssetId: null });
        return null;
      }
      const file = await this.media.markReady(tx, upload.id);
      cut = { file, doc: pdf.doc };
      const sample = await this.cutSample(tx, book, file, book.samplePages, pdf.doc);
      if (sample.write) writes.push(sample.write);
      dropped = await this.media.releaseAssets(tx, [book.fileAssetId, book.sampleAssetId]);
      const saved = await this.repo.update(tx, book.id, {
        fileAssetId: file.id,
        sampleAssetId: sample.sampleId,
        uploadAssetId: null,
        pageCount: pdf.pageCount,
        version: book.version + 1,
      });
      await this.audit.record(tx, {
        action: 'content.book.file',
        entityType: 'book',
        entityId: book.id,
        before: { fileName: book.fileAssetId ? 'replaced' : null },
        after: { fileName: file.fileName, sizeBytes: file.sizeBytes, pageCount: pdf.pageCount },
      });
      return this.detail(tx, saved);
    });
    await this.afterCommit(writes, dropped);
    if (cut) await this.pages.prepare(cut.file, cut.doc);
    if (refused) {
      // A protected file has its own message: the teacher saves it without the password.
      const code = refused === 'ENCRYPTED' ? 'BOOK_FILE_ENCRYPTED' : 'BOOK_FILE_INVALID';
      throw new AppError(code, HttpStatus.UNPROCESSABLE_ENTITY, {
        extensions: { reason: refused },
      });
    }
    return detail!;
  }

  /** A short-lived address for the team to open the full book or its sample. */
  async fileUrl(id: string, part: 'file' | 'sample'): Promise<{ url: string }> {
    const asset = await this.database.transaction(async (tx) => {
      const book = await this.found(tx, id);
      return this.media.asset(tx, part === 'file' ? book.fileAssetId : book.sampleAssetId);
    });
    if (!asset) throw new AppError('MEDIA_NOT_FOUND', HttpStatus.NOT_FOUND);
    return { url: await this.media.fileUrl(asset) };
  }

  // ---- The cover ----

  async setCover(id: string, bytes: Uint8Array): Promise<BookDetail> {
    if (bytes.length > PHOTO_MAX_BYTES) {
      throw new AppError('PHOTO_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
        extensions: { limitBytes: PHOTO_MAX_BYTES },
      });
    }
    const type = detectPhotoType(bytes.subarray(0, 16));
    if (!type) throw new AppError('PHOTO_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    const ref = await this.photos.save(actingMember().workspaceId, bytes, type);
    try {
      return await this.changeCover(id, ref);
    } catch (error) {
      await this.removeCover(ref);
      throw error;
    }
  }

  clearCover(id: string): Promise<BookDetail> {
    return this.changeCover(id, null);
  }

  private async changeCover(id: string, ref: string | null): Promise<BookDetail> {
    let old: string | null = null;
    const detail = await this.database.transaction(async (tx) => {
      const book = await this.repo.lock(tx, id);
      if (!book) throw notFound();
      old = book.coverRef;
      const saved = await this.repo.update(tx, book.id, {
        coverRef: ref,
        version: book.version + 1,
      });
      await this.audit.record(tx, {
        action: 'content.book.cover',
        entityType: 'book',
        entityId: book.id,
        before: { cover: book.coverRef !== null },
        after: { cover: ref !== null },
      });
      return this.detail(tx, saved);
    });
    if (old && old !== ref) await this.removeCover(old);
    return detail;
  }

  // ---- Helpers ----

  /**
   * Cuts the sample pages into a new stored file (written after the commit). Returns its id, or
   * null when there is no file or no sample.
   */
  private async cutSample(
    tx: Tx,
    book: BookRow,
    file: MediaAssetRow | undefined,
    pages: number,
    opened?: PDFDocument,
  ): Promise<{ sampleId: string | null; write?: () => Promise<void> }> {
    if (!file || pages === 0) return { sampleId: null };
    let doc = opened;
    if (!doc) {
      const bytes = await this.media.uploadedBytes(file);
      const pdf = bytes && (await openPdf(bytes));
      if (!pdf || !pdf.ok) return { sampleId: null };
      doc = pdf.doc;
    }
    const { asset, write } = await this.media.storeMade(tx, {
      fileName: sampleName(book.title),
      bytes: await samplePdf(doc, pages),
    });
    return { sampleId: asset.id, write };
  }

  /** A book with codes still usable is not deleted: cards for it may be out there (M2.2). */
  private async refuseIfCodesOpen(tx: Tx, bookId: string): Promise<void> {
    if (await this.holdings.hasOpenCodes(tx, { kind: 'BOOK', id: bookId })) {
      throw new AppError('BOOK_HAS_CODES', HttpStatus.CONFLICT);
    }
    if (await this.holdings.hasPendingReceipts(tx, { kind: 'BOOK', id: bookId })) {
      throw new AppError('BOOK_HAS_RECEIPTS', HttpStatus.CONFLICT);
    }
  }

  /** A book anyone was given (and not revoked) keeps its buyers: no draft, no delete. */
  private async refuseIfHeld(tx: Tx, bookId: string): Promise<void> {
    if (await this.holdings.hasHolders(tx, { kind: 'BOOK', id: bookId })) {
      throw new AppError('BOOK_HAS_BUYERS', HttpStatus.CONFLICT);
    }
  }

  private async changeStatus(
    id: string,
    version: number,
    action: string,
    next: (book: BookRow) => BookChange,
    guard?: (tx: Tx, book: BookRow) => Promise<void>,
  ): Promise<BookDetail> {
    return this.database.transaction(async (tx) => {
      const book = await this.locked(tx, id, version);
      const change = next(book);
      await guard?.(tx, book);
      const saved = await this.repo.update(tx, book.id, {
        ...change,
        version: book.version + 1,
      });
      await this.audit.record(tx, {
        action,
        entityType: 'book',
        entityId: book.id,
        before: { status: book.status },
        after: { status: saved.status },
      });
      return this.detail(tx, saved);
    });
  }

  /** Writes made files, then deletes released bytes; failures are logged (rows are committed). */
  private async afterCommit(writes: (() => Promise<void>)[], refs: string[]): Promise<void> {
    for (const write of writes) {
      await write().catch((error: unknown) => {
        this.logger.error(`Could not write a book sample: ${String(error)}`);
      });
    }
    await this.media.removeBytes(refs);
  }

  private async removeCover(ref: string): Promise<void> {
    await this.photos.remove(ref).catch((error: unknown) => {
      this.logger.warn(`Could not remove book cover ${ref}: ${String(error)}`);
    });
  }

  private async found(tx: Tx, id: string): Promise<BookRow> {
    const book = await this.repo.find(tx, id, actingTeacherId());
    if (!book) throw notFound();
    return book;
  }

  private async locked(tx: Tx, id: string, version: number): Promise<BookRow> {
    const book = await this.repo.lock(tx, id);
    if (!book) throw notFound();
    if (book.version !== version) {
      throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
        extensions: { currentVersion: book.version },
      });
    }
    return book;
  }

  private async checkGradeAndSubject(tx: Tx, gradeLevelId: string, subjectId: string) {
    const errors: { field: string; code: string }[] = [];
    if (!(await this.taxonomy.isActiveGrade(tx, gradeLevelId))) {
      errors.push({ field: 'gradeLevelId', code: 'INVALID' });
    }
    if (
      !(await this.taxonomy.isActiveSubject(tx, subjectId)) ||
      !(await this.taxonomy.gradeStudies(tx, gradeLevelId, subjectId))
    ) {
      errors.push({ field: 'subjectId', code: 'INVALID' });
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors });
  }

  private summary(b: BookRow): BookSummary {
    return {
      id: b.id,
      title: b.title,
      status: b.status,
      gradeLevelId: b.gradeLevelId,
      subjectId: b.subjectId,
      coverUrl: b.coverRef ? this.photos.url(b.coverRef) : null,
      pageCount: b.pageCount,
      samplePages: b.samplePages,
      alsoPrinted: b.alsoPrinted,
      hasFile: b.fileAssetId !== null,
      publishedAt: b.publishedAt?.toISOString() ?? null,
      version: b.version,
      createdAt: b.createdAt.toISOString(),
      updatedAt: b.updatedAt.toISOString(),
    };
  }

  private async detail(tx: Tx, b: BookRow): Promise<BookDetail> {
    const file = await this.media.asset(tx, b.fileAssetId);
    const sample = await this.media.asset(tx, b.sampleAssetId);
    const fileOf = (a: MediaAssetRow | undefined) =>
      a ? { id: a.id, fileName: a.fileName, sizeBytes: a.sizeBytes } : null;
    return {
      ...this.summary(b),
      description: b.description,
      file: fileOf(file),
      sample: fileOf(sample),
      uploading: b.uploadAssetId !== null,
      courses: await this.repo.courses(tx, b.id),
    };
  }
}

function notFound(): AppError {
  return new AppError('BOOK_NOT_FOUND', HttpStatus.NOT_FOUND);
}

function statusConflict(currentState: string): AppError {
  return new AppError('BOOK_STATUS_CONFLICT', HttpStatus.CONFLICT, {
    extensions: { currentState },
  });
}

function editable(b: BookRow) {
  return {
    title: b.title,
    description: b.description,
    gradeLevelId: b.gradeLevelId,
    subjectId: b.subjectId,
    samplePages: b.samplePages,
    alsoPrinted: b.alsoPrinted,
  };
}

/** "<title> - sample.pdf", without characters a file name cannot hold. */
function sampleName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80)} - sample.pdf`;
}
