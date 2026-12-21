import sharp from 'sharp';

/** Longest side kept: enough to read a phone's screenshot or a photo of a paper receipt. */
const MAX_SIDE = 2400;
/** Refused before decoding: a small file can unpack into a huge picture. */
const MAX_PIXELS = 50_000_000;
const COLUMNS = 128;
const ROWS = 192;
/** Steps in brightness, of 255. */
const CLEAR = 24;
const FAINT = 6;

/** `0` and `1`, for `payment_requests.image_marks` and `image_faint`. */
export interface Fingerprint {
  marks: string;
  faint: string;
}

export interface ReceiptImage {
  /** A clean JPEG: upright, not larger than needed, without the phone's hidden data (place, time). */
  bytes: Uint8Array;
  fingerprint: Fingerprint;
}

/** Reads an uploaded receipt and makes the copy that is kept. Null when it is not a picture. */
export async function readReceipt(uploaded: Uint8Array): Promise<ReceiptImage | null> {
  try {
    const bytes = await sharp(uploaded, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { bytes: new Uint8Array(bytes), fingerprint: await fingerprint(bytes) };
  } catch {
    return null;
  }
}

/**
 * Where the picture gets darker from left to right, on a 128 x 192 grid. Receipts from one app
 * share a layout, so the grid is fine enough for their names and numbers to tell them apart. Clear
 * edges and faint ones are kept apart: saving or resizing a picture moves an edge a little, but
 * hardly ever turns a clear one into nothing.
 */
async function fingerprint(jpeg: Uint8Array): Promise<Fingerprint> {
  const pixels = await sharp(jpeg)
    .greyscale()
    .resize(COLUMNS + 1, ROWS, { fit: 'fill' })
    .raw()
    .toBuffer();
  let marks = '';
  let faint = '';
  for (let y = 0; y < ROWS; y++) {
    const row = y * (COLUMNS + 1);
    for (let x = 0; x < COLUMNS; x++) {
      const step = pixels[row + x] - pixels[row + x + 1];
      marks += step > CLEAR ? '1' : '0';
      faint += step > FAINT ? '1' : '0';
    }
  }
  return { marks, faint };
}

/**
 * Two pictures are near copies when the clear marks of one missing even faintly from the other,
 * both ways, are fewer than this part of their marks.
 */
export const NEAR_COPY = 0.1;
/** An almost empty picture has too few marks to compare. */
export const MIN_MARKS = 30;
