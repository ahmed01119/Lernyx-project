import { PDFDocument } from 'pdf-lib';

export type PdfCheck =
  | { ok: true; pageCount: number; doc: PDFDocument }
  | { ok: false; reason: 'UNREADABLE' | 'ENCRYPTED' | 'EMPTY' };

/**
 * Opens a book's PDF (M1.6): counts its pages. A file pdf-lib cannot read, a protected (encrypted)
 * file, whose pages cannot be cut into a sample, or a file with no pages is refused.
 */
export async function openPdf(bytes: Uint8Array): Promise<PdfCheck> {
  let doc: PDFDocument;
  let pageCount: number;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (doc.isEncrypted) return { ok: false, reason: 'ENCRYPTED' };
    // A damaged file can load and still fail here.
    pageCount = doc.getPageCount();
  } catch {
    return { ok: false, reason: 'UNREADABLE' };
  }
  if (pageCount === 0) return { ok: false, reason: 'EMPTY' };
  return { ok: true, pageCount, doc };
}

/** A new PDF with the first `pages` pages of the book (never more than it has). */
export async function samplePdf(book: PDFDocument, pages: number): Promise<Uint8Array> {
  const sample = await PDFDocument.create();
  const count = Math.min(pages, book.getPageCount());
  const copied = await sample.copyPages(
    book,
    Array.from({ length: count }, (_, i) => i),
  );
  for (const page of copied) sample.addPage(page);
  sample.setTitle(book.getTitle() ?? '');
  return sample.save();
}
