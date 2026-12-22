import { QUESTION_IMAGE_MAX_PX } from '@edu/shared';
import sharp from 'sharp';

/** Refused before decoding: a small file can unpack into a huge picture. */
const MAX_PIXELS = 25_000_000;

/**
 * Reads a question's picture (an equation, a drawing, a table) and makes the copy that is kept: a
 * WebP no wider or taller than QUESTION_IMAGE_MAX_PX, without hidden data. Null when it is not a
 * picture.
 */
export async function readQuestionImage(uploaded: Uint8Array): Promise<Uint8Array | null> {
  try {
    const image = sharp(uploaded, { limitInputPixels: MAX_PIXELS }).rotate();
    const { width, height } = await image.metadata();
    if (!width || !height) return null;
    const bytes = await image
      .resize(QUESTION_IMAGE_MAX_PX, QUESTION_IMAGE_MAX_PX, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      // Drawings and text stay sharp at this quality; a white page compresses well.
      .webp({ quality: 85 })
      .toBuffer();
    return new Uint8Array(bytes);
  } catch {
    return null;
  }
}
