import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PDFDocument } from 'pdf-lib';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService } from '../../../database/database.service.js';
import { bundlePages, type BundledPage } from '../domain/book-pages.js';
import { openPdf } from '../domain/pdf-book.js';
import { BookRepository } from '../infrastructure/book.repository.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { FileScans } from './file-scans.js';
import { MEDIA_STORAGE, type MediaStorage } from './media-storage.port.js';

export interface PageBundle {
  ref: string;
  pages: BundledPage[];
}

/**
 * A book's separate pages (M2.4b): cut when its file is uploaded, or the first time someone reads
 * a book uploaded before that.
 */
@Injectable()
export class BookPagesService {
  private readonly logger = new Logger(BookPagesService.name);
  /** Cuts under way in this process, so readers arriving together wait for one. */
  private readonly cutting = new Map<string, Promise<PageBundle | null>>();

  constructor(
    private readonly database: DatabaseService,
    private readonly books: BookRepository,
    private readonly scans: FileScans,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  /** After an upload, with the PDF already open. A failure is logged: reading tries again. */
  async prepare(file: MediaAssetRow, doc: PDFDocument): Promise<void> {
    try {
      await this.cut(file, doc);
    } catch (error) {
      this.logger.error(`Could not cut book file ${file.id} into pages: ${String(error)}`);
    }
  }

  /**
   * The pages of a book's file, or null when the file cannot be read any more. They are parts of
   * the file, so they open when it does (M12.3b).
   */
  async of(file: MediaAssetRow): Promise<PageBundle | null> {
    await this.scans.admit(file.providerRef, requestContext.get()?.userId);
    const kept = await this.database.transaction((tx) => this.books.bundle(tx, file.id), {
      workspaceId: file.workspaceId,
    });
    return kept ?? this.cut(file);
  }

  read(bundle: PageBundle, page: BundledPage): Promise<Uint8Array> {
    return this.storage.reader(bundle.ref)(page.offset, page.length);
  }

  private cut(file: MediaAssetRow, doc?: PDFDocument): Promise<PageBundle | null> {
    let work = this.cutting.get(file.id);
    if (!work) {
      work = this.cutNow(file, doc).finally(() => this.cutting.delete(file.id));
      this.cutting.set(file.id, work);
    }
    return work;
  }

  private async cutNow(file: MediaAssetRow, opened?: PDFDocument): Promise<PageBundle | null> {
    let doc = opened;
    if (!doc) {
      const pdf = await openPdf(await this.storage.reader(file.providerRef)(0, file.sizeBytes));
      if (!pdf.ok) return null;
      doc = pdf.doc;
    }
    const { bytes, pages } = await bundlePages(doc);
    const ref = this.storage.newRef(file.workspaceId);
    await this.storage.write(ref, bytes);
    const scope = { workspaceId: file.workspaceId };
    try {
      const kept = await this.database.transaction(
        (tx) =>
          this.books.insertBundle(tx, {
            mediaAssetId: file.id,
            workspaceId: file.workspaceId,
            ref,
            pages,
          }),
        scope,
      );
      if (kept) return { ref, pages };
    } catch (error) {
      await this.storage.remove(ref);
      throw error;
    }
    // Another server cut it first: theirs is used.
    await this.storage.remove(ref);
    const theirs = await this.database.transaction((tx) => this.books.bundle(tx, file.id), scope);
    return theirs ?? null;
  }
}
