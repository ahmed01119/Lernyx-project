import sharp from 'sharp';

/** Longest side kept: enough to read a photographed page of the book. */
const MAX_SIDE = 2400;
/** Refused before decoding: a small file can unpack into a huge picture. */
const MAX_PIXELS = 50_000_000;
const PDF_HEAD = '%PDF-';

export interface HandInCopy {
  bytes: Uint8Array;
  contentType: 'image/jpeg' | 'application/pdf';
}

/**
 * Reads a file a student hands in (M3.5a) and makes the copy that is kept. A PDF is kept as it
 * is; a picture becomes a JPEG, upright, not larger than needed and without the phone's hidden
 * data. Null when it is neither.
 */
export async function readHandInFile(uploaded: Uint8Array): Promise<HandInCopy | null> {
  if (new TextDecoder().decode(uploaded.subarray(0, PDF_HEAD.length)) === PDF_HEAD) {
    return { bytes: uploaded, contentType: 'application/pdf' };
  }
  try {
    const bytes = await sharp(uploaded, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { bytes: new Uint8Array(bytes), contentType: 'image/jpeg' };
  } catch {
    return null;
  }
}

/** The name a kept file goes by: its place in the hand-in and its type. */
export function handInFileName(position: number, contentType: HandInCopy['contentType']): string {
  return `${contentType === 'application/pdf' ? 'file' : 'page'}-${position + 1}.${
    contentType === 'application/pdf' ? 'pdf' : 'jpg'
  }`;
}

/** Sent after the due time. Without a due time nothing is late. */
export function isLate(dueAt: Date | null, at: Date): boolean {
  return !!dueAt && at.getTime() > dueAt.getTime();
}
