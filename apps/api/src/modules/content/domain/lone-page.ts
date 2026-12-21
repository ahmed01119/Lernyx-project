import {
  decodePDFRawStream,
  PDFArray,
  PDFContentStream,
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFPage,
  PDFRawStream,
  PDFStream,
} from 'pdf-lib';

/**
 * Makes a page stand alone before it is copied out of its book (M2.4b). Copying follows every
 * reference, and many books have pages that point at the rest: one list of pictures and fonts
 * shared by all pages, a contents page linking to every other page. Left as they are, "one page"
 * would carry the whole book, in size and in content. The page looks the same afterwards; its
 * links are gone.
 */
export function isolatePage(doc: PDFDocument, page: PDFPage): void {
  const node = page.node;
  for (const key of ['B', 'AA', 'Metadata', 'PieceInfo', 'Thumb', 'StructParents']) {
    node.delete(PDFName.of(key));
  }
  keepDrawnNotes(doc, page);
  keepUsedResources(doc, page);
}

/** Notes drawn on the page (highlights, stamps) stay, without what they point at. */
function keepDrawnNotes(doc: PDFDocument, page: PDFPage): void {
  const notes = page.node.Annots();
  if (!notes) return;
  const kept: PDFDict[] = [];
  for (let i = 0; i < notes.size(); i++) {
    const note = doc.context.lookup(notes.get(i));
    if (!(note instanceof PDFDict)) continue;
    const subtype = note.lookup(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Link') || !note.has(PDFName.of('AP'))) continue;
    const alone = doc.context.obj({});
    for (const key of ['Type', 'Subtype', 'Rect', 'AP', 'AS', 'F', 'C', 'CA', 'QuadPoints']) {
      const value = note.get(PDFName.of(key));
      if (value) alone.set(PDFName.of(key), value);
    }
    kept.push(alone);
  }
  if (kept.length) page.node.set(PDFName.of('Annots'), doc.context.obj(kept));
  else page.node.delete(PDFName.of('Annots'));
}

/** Kinds of resources worth trimming: pictures and drawings, and fonts. */
const TRIMMED = ['XObject', 'Font'];

function keepUsedResources(doc: PDFDocument, page: PDFPage): void {
  const resources = page.node.Resources();
  if (!resources) return;
  const used = new Set<string>();
  if (!namesIn(doc, page.node.Contents(), used)) return;
  // An old kind of drawing uses its page's resources instead of its own: its names count too.
  const drawings = resources.lookup(PDFName.of('XObject'));
  if (drawings instanceof PDFDict && !withBorrowed(doc, drawings, used)) return;

  const alone = doc.context.obj({});
  for (const [key, value] of resources.entries()) alone.set(key, value);
  for (const kind of TRIMMED) {
    const all = resources.lookup(PDFName.of(kind));
    if (!(all instanceof PDFDict)) continue;
    const kept = doc.context.obj({});
    for (const [name, value] of all.entries()) {
      if (used.has(name.decodeText())) kept.set(name, value);
    }
    alone.set(PDFName.of(kind), kept);
  }
  page.node.set(PDFName.of('Resources'), alone);
}

/** Adds the names used by drawings without resources of their own; false if one is unreadable. */
function withBorrowed(doc: PDFDocument, drawings: PDFDict, used: Set<string>): boolean {
  const seen = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, value] of drawings.entries()) {
      const key = name.decodeText();
      if (seen.has(key) || !used.has(key)) continue;
      seen.add(key);
      grew = true;
      const drawing = doc.context.lookup(value);
      if (!(drawing instanceof PDFStream)) continue;
      const isForm = drawing.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Form');
      if (!isForm || drawing.dict.has(PDFName.of('Resources'))) continue;
      if (!namesIn(doc, drawing, used)) return false;
    }
  }
  return true;
}

/** Collects every `/Name` in the drawing instructions; false when they cannot be read. */
function namesIn(doc: PDFDocument, contents: unknown, used: Set<string>): boolean {
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((ref) => doc.context.lookup(ref))
      : contents
        ? [contents]
        : [];
  try {
    for (const stream of streams) {
      let bytes: Uint8Array;
      if (stream instanceof PDFRawStream) bytes = decodePDFRawStream(stream).decode();
      else if (stream instanceof PDFContentStream) bytes = stream.getUnencodedContents();
      else return false;
      const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1');
      for (const [, name] of text.matchAll(/\/([^\s/<>[\](){}%]+)/g)) {
        used.add(PDFName.of(name).decodeText());
      }
    }
    return true;
  } catch {
    return false;
  }
}
