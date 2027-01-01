import { degrees, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { bundlePages, stampPage } from './book-pages.js';
import { outlineText } from './mark-outline.js';

/** Bytes that do not compress, so sizes tell what a file carries. */
const noise = (size: number) => {
  let seed = 7;
  return Uint8Array.from({ length: size }, () => {
    seed = (seed * 48271) % 2147483647;
    return seed & 255;
  });
};

/** A book whose pages share one list of pictures and whose first page links to all the others. */
async function tangledBook(pages: number): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const pictures = doc.context.obj({});
  for (let i = 0; i < pages; i++) {
    const picture = doc.context.stream(noise(20_000), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 100,
      Height: 200,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
    });
    pictures.set(PDFName.of(`Im${i}`), doc.context.register(picture));
  }
  const shared = doc.context.register(doc.context.obj({ XObject: pictures }));
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([400, 600]);
    page.node.set(PDFName.of('Resources'), shared);
    page.node.set(
      PDFName.of('Contents'),
      doc.context.register(doc.context.stream(`q 100 0 0 200 0 0 cm /Im${i} Do Q`)),
    );
  }
  const links = doc.getPages().map((page) =>
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [0, 0, 10, 10],
      Contents: PDFString.of('Chapter'),
      Dest: [page.ref, 'Fit'],
    }),
  );
  doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj(links));
  return PDFDocument.load(await doc.save());
}

describe('bundlePages', () => {
  it('cuts pages that open on their own, with their size as seen', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    doc.addPage([842, 595]);
    doc.addPage([595, 842]).setRotation(degrees(90));
    const { bytes, pages } = await bundlePages(doc);
    expect(pages.map((p) => [p.width, p.height])).toEqual([
      [595, 842],
      [842, 595],
      [842, 595],
    ]);
    expect(bytes.length).toBe(pages.reduce((sum, p) => sum + p.length, 0));
    for (const p of pages) {
      const alone = await PDFDocument.load(bytes.subarray(p.offset, p.offset + p.length));
      expect(alone.getPageCount()).toBe(1);
    }
  });

  it('gives each page its own content only', async () => {
    const { bytes, pages } = await bundlePages(await tangledBook(6));
    // One 20 kB picture each, not all six; the page of links does not carry the linked pages.
    for (const p of pages) expect(p.length).toBeLessThan(25_000);
    const first = await PDFDocument.load(bytes.subarray(0, pages[0].length));
    const pictures = first.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    expect(pictures.keys().map((k) => k.decodeText())).toEqual(['Im0']);
    expect(first.getPage(0).node.Annots()).toBeUndefined();
  });
});

describe('the mark', () => {
  it('draws Arabic names joined, from the right, with digits after them', () => {
    const joined = outlineText('ندى');
    const apart = ['ن', 'د', 'ى'].map((c) => outlineText(c).width).reduce((a, b) => a + b);
    // Joined letters are narrower than the same letters standing alone.
    expect(joined.width).toBeLessThan(apart);
    const full = outlineText('ندى · 9095');
    expect(full.width).toBeGreaterThan(joined.width);
    // Read from the right: the digits are drawn first, at the left end.
    expect(full.path.startsWith(outlineText('9095').path.slice(0, 40))).toBe(true);
    expect(outlineText('John · 1234').path.startsWith(outlineText('John').path.slice(0, 40))).toBe(
      true,
    );
  });

  it('is printed into the page, which stays one readable page', async () => {
    const { bytes, pages } = await bundlePages(await tangledBook(2));
    const page = bytes.subarray(0, pages[0].length);
    const stamped = await stampPage(page, outlineText('ندى عماد · 9095'));
    expect(stamped.length).toBeGreaterThan(page.length);
    expect((await PDFDocument.load(stamped)).getPageCount()).toBe(1);
  });
});
