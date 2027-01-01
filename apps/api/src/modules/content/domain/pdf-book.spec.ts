import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { openPdf, samplePdf } from './pdf-book.js';

async function book(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  return doc.save();
}

describe('book PDFs', () => {
  it('counts pages and cuts the first ones as a sample', async () => {
    const opened = await openPdf(await book(12));
    expect(opened).toMatchObject({ ok: true, pageCount: 12 });
    if (!opened.ok) return;
    const sample = await openPdf(await samplePdf(opened.doc, 3));
    expect(sample).toMatchObject({ ok: true, pageCount: 3 });
    const all = await openPdf(await samplePdf(opened.doc, 50));
    expect(all).toMatchObject({ ok: true, pageCount: 12 });
  });

  it('refuses what is not a readable PDF', async () => {
    const fake = new TextEncoder().encode('%PDF-1.7\nnot really a pdf');
    expect(await openPdf(fake)).toEqual({ ok: false, reason: 'UNREADABLE' });
  });
});
