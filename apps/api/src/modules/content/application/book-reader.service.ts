import { HttpStatus, Injectable } from '@nestjs/common';
import { type BookReading, watermarkText } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceAccessService } from '../../workspaces/application/workspace-access.service.js';
import { stampPage } from '../domain/book-pages.js';
import { type MarkOutline, outlineText } from '../domain/mark-outline.js';
import { BookRepository } from '../infrastructure/book.repository.js';
import { editionFor } from '../domain/book-editions.js';
import type { BookRow } from '../infrastructure/book.schema.js';
import { LearningRepository, type WatchWorkspace } from '../infrastructure/learning.repository.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { BookPagesService } from './book-pages.service.js';

/** A person turning pages stays far below these; a program copying the book does not. */
const PAGES_A_MINUTE: RateLimit = { name: 'book-page-user', limit: 60, windowSeconds: 60 };
const PAGES_AN_HOUR: RateLimit = { name: 'book-page-user-hour', limit: 600, windowSeconds: 3600 };

interface Reader {
  workspace: WatchWorkspace;
  userId: string;
  /** On the teacher's team: any book with a file, as a preview. */
  staff: boolean;
}

/**
 * Reading a held book (M2.4b), one page at a time. Every page checks the student's access again
 * and, when the teacher turned the mark on (D10), carries the reader's name inside it. The whole
 * file has no address a student could open.
 */
@Injectable()
export class BookReaderService {
  constructor(
    private readonly database: DatabaseService,
    private readonly books: BookRepository,
    private readonly media: MediaRepository,
    private readonly learning: LearningRepository,
    private readonly access: WorkspaceAccessService,
    private readonly holdings: AccessLookup,
    private readonly pages: BookPagesService,
    private readonly limiter: RateLimiter,
  ) {}

  async open(slug: string, bookId: string): Promise<BookReading> {
    const reader = await this.reader(slug);
    const { book, file, at } = await this.inScope(reader, async (tx) => {
      const found = await this.readable(tx, reader, bookId);
      const [position] = reader.staff
        ? []
        : await this.books.positions(tx, reader.userId, [bookId]);
      return { ...found, at: position?.page ?? 1 };
    });
    const bundle = await this.pages.of(file);
    if (!bundle) throw new AppError('BOOK_FILE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    return {
      book: { id: book.id, title: book.title },
      teacher: { slug: reader.workspace.slug, name: reader.workspace.name },
      file: file.id,
      pages: bundle.pages.map((p) => [p.width, p.height]),
      page: Math.min(at, bundle.pages.length),
      preview: reader.staff,
    };
  }

  /** One page as a PDF. `fileId` is the file the reader opened. */
  async page(slug: string, bookId: string, number: number, fileId: string): Promise<Uint8Array> {
    const reader = await this.reader(slug);
    await this.limiter.hitAll([
      [PAGES_A_MINUTE, reader.userId],
      [PAGES_AN_HOUR, reader.userId],
    ]);
    const { file, viewer } = await this.inScope(reader, async (tx) => ({
      ...(await this.readable(tx, reader, bookId)),
      // The team sees its own names, so the teacher sees what students see.
      viewer: reader.workspace.watermark
        ? await this.learning.viewer(tx, reader.userId)
        : undefined,
    }));
    if (file.id !== fileId) throw new AppError('BOOK_FILE_CHANGED', HttpStatus.CONFLICT);
    const bundle = await this.pages.of(file);
    const page = bundle?.pages.at(number - 1);
    if (!bundle || !page) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const bytes = await this.pages.read(bundle, page);
    if (!viewer) return bytes;
    return stampPage(bytes, markOf(watermarkText(viewer.fullName, viewer.phone, viewer.email)));
  }

  /** Remembers where the student stopped. */
  async stopAt(slug: string, bookId: string, page: number): Promise<void> {
    const reader = await this.reader(slug);
    if (reader.staff) return;
    await this.inScope(reader, async (tx) => {
      const { book, pageCount } = await this.readable(tx, reader, bookId);
      await this.books.savePosition(tx, {
        userId: reader.userId,
        bookId: book.id,
        workspaceId: reader.workspace.id,
        page: Math.min(page, pageCount ?? page),
      });
    });
  }

  // ---- Helpers ----

  /**
   * A book this person may read now: staff any with a file; students one they hold, shown or
   * archived (archived books stay with their buyers), in the edition that is theirs (M9.2).
   */
  private async readable(
    tx: Tx,
    reader: Reader,
    bookId: string,
  ): Promise<{ book: BookRow; file: MediaAssetRow; pageCount: number | null }> {
    const book = await this.books.find(tx, bookId);
    if (!book || (!reader.staff && book.status === 'DRAFT')) {
      throw new AppError('BOOK_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    let read: { fileAssetId: string | null; pageCount: number | null } = book;
    if (!reader.staff) {
      const held = await this.holdings.holding(tx, reader.userId, { kind: 'BOOK', id: book.id });
      if (!held) throw new AppError('BOOK_LOCKED', HttpStatus.FORBIDDEN);
      const editions = await this.books.editions(tx, [book.id]);
      const number = editionFor(held.edition, editions);
      if (number < book.edition) read = editions.find((e) => e.number === number) ?? book;
    }
    const file = read.fileAssetId && (await this.media.findAsset(tx, read.fileAssetId));
    if (!file) throw new AppError('BOOK_NO_FILE', HttpStatus.CONFLICT);
    return { book, file, pageCount: read.pageCount };
  }

  private async reader(slug: string): Promise<Reader> {
    const userId = currentUserId();
    const workspace = await this.database.transaction(
      (tx) => this.learning.activeWorkspace(tx, slug),
      {},
    );
    if (!workspace) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const access = await this.access.resolve(workspace.id, userId);
    return { workspace, userId, staff: !!access?.permissions.includes('content.book.view') };
  }

  private inScope<T>(reader: Reader, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, {
      workspaceId: reader.workspace.id,
      userId: reader.userId,
    });
  }
}

/** The last few names laid out: a reader asks for many pages in a row. */
const marks = new Map<string, MarkOutline>();
const MARKS_KEPT = 200;

function markOf(text: string): MarkOutline {
  let mark = marks.get(text);
  if (!mark) {
    mark = outlineText(text);
    if (marks.size >= MARKS_KEPT) marks.delete(marks.keys().next().value!);
    marks.set(text, mark);
  }
  return mark;
}
