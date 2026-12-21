import { LOGO_MIN_PX, LOGO_SIZE_PX } from '@edu/shared';
import sharp from 'sharp';

/** Refused before decoding: a small file can unpack into a huge picture. */
const MAX_PIXELS = 25_000_000;
/** A square cropped in a browser may be off by a pixel or two. */
const SQUARE_SLACK = 2;

/**
 * Reads an uploaded logo and makes the copy that is kept: a LOGO_SIZE_PX PNG square, so a
 * transparent background stays transparent, without hidden data. Null when it is not a square
 * picture of at least LOGO_MIN_PX.
 */
export async function readLogo(uploaded: Uint8Array): Promise<Uint8Array | null> {
  try {
    const image = sharp(uploaded, { limitInputPixels: MAX_PIXELS }).rotate();
    const { width, height } = await image.metadata();
    if (!width || !height) return null;
    if (Math.abs(width - height) > SQUARE_SLACK || Math.min(width, height) < LOGO_MIN_PX) {
      return null;
    }
    const bytes = await image
      .resize(LOGO_SIZE_PX, LOGO_SIZE_PX, { fit: 'cover' })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return new Uint8Array(bytes);
  } catch {
    return null;
  }
}
