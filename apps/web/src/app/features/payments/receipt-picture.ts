/** Longest side sent; the API keeps no more than this either. */
const MAX_SIDE = 2400;
/** Smaller files go as they are: making them again would only blur them. */
const SMALL_BYTES = 1.5 * 1024 * 1024;

/**
 * Gets a chosen picture ready to send: a big phone photo is made smaller first, so it uploads
 * quickly on a slow connection. Null when the browser cannot read it as a picture.
 */
export async function prepareReceipt(file: File): Promise<Blob | null> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    const known = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    if (known && scale === 1 && file.size <= SMALL_BYTES) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const context = canvas.getContext('2d')!;
    // A see-through screenshot would turn black as a JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.86));
  } finally {
    picture.close();
  }
}
