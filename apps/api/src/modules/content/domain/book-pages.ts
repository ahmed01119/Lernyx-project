import { degrees, PDFDocument, rgb } from 'pdf-lib';
import { isolatePage } from './lone-page.js';
import type { MarkOutline } from './mark-outline.js';

/** One page inside a bundle: its size as seen (turned pages included) and where its bytes are. */
export interface BundledPage {
  width: number;
  height: number;
  offset: number;
  length: number;
}

/**
 * Cuts a book into one-page PDFs, kept one after another in a single file (M2.4b): the reader asks
 * for a page and never gets more than that page. The open book is changed on the way (its pages lose
 * their links): do not save it afterwards.
 */
export async function bundlePages(
  book: PDFDocument,
): Promise<{ bytes: Uint8Array; pages: BundledPage[] }> {
  const parts: Uint8Array[] = [];
  const pages: BundledPage[] = [];
  let offset = 0;
  for (let i = 0; i < book.getPageCount(); i++) {
    isolatePage(book, book.getPage(i));
    const single = await PDFDocument.create({ updateMetadata: false });
    const [page] = await single.copyPages(book, [i]);
    single.addPage(page);
    const bytes = await single.save();
    const box = page.getCropBox();
    const turned = page.getRotation().angle % 180 !== 0;
    pages.push({
      width: Math.round(turned ? box.height : box.width),
      height: Math.round(turned ? box.width : box.height),
      offset,
      length: bytes.length,
    });
    parts.push(bytes);
    offset += bytes.length;
    // Lets other requests through between pages of a long book.
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { bytes: Buffer.concat(parts), pages };
}

/** Light enough to read through, dark enough to stay after a photo or a scan. */
const MARK_OPACITY = 0.16;
/** The mark's width as a share of the page's shorter side. */
const MARK_WIDTH = 0.46;
const MARK_ANGLE = 28;
/** Where the marks' middles go, as shares of the page: no part of a page is without one. */
const MARK_SPOTS = [
  [0.28, 0.86],
  [0.72, 0.66],
  [0.28, 0.42],
  [0.72, 0.2],
] as const;

/**
 * Prints the reader's name on a one-page PDF (D10, M2.4b). It is drawn into the page itself, as
 * shapes, so whoever takes the page out of the browser takes the name with it.
 */
export async function stampPage(bytes: Uint8Array, mark: MarkOutline): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(0);
  const box = page.getCropBox();
  const turn = page.getRotation().angle;
  const scale = (Math.min(box.width, box.height) * MARK_WIDTH) / mark.width;
  // Along the reading direction, whichever way the page is turned.
  const angle = MARK_ANGLE + turn;
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const [halfW, halfH] = [(mark.width * scale) / 2, (mark.height * scale) / 2];
  for (const spot of MARK_SPOTS) {
    const [x, y] = onPage(spot, turn);
    page.drawSvgPath(mark.path, {
      // The path starts at its left end on the baseline; the spot is its middle.
      x: box.x + box.width * x - halfW * cos + halfH * sin,
      y: box.y + box.height * y - halfW * sin - halfH * cos,
      scale,
      rotate: degrees(angle),
      color: rgb(0.35, 0.35, 0.38),
      opacity: MARK_OPACITY,
    });
  }
  return doc.save();
}

/** A spot as the reader sees the page (from its bottom left), on the page before it is turned. */
function onPage([right, up]: readonly [number, number], turn: number): [number, number] {
  switch (((turn % 360) + 360) % 360) {
    case 90:
      return [1 - up, right];
    case 180:
      return [1 - right, 1 - up];
    case 270:
      return [up, 1 - right];
    default:
      return [right, up];
  }
}
