import { FileInterceptor } from '@nestjs/platform-express';

// Read to the end up to this size, so the browser gets a clear answer instead of a cut connection;
// the services hold pictures to HELP_LIMITS.pictureBytes.
const UPLOAD_CUT_BYTES = 8 * 1024 * 1024;

/** One optional `picture` beside the words of a message. */
export const picture = () =>
  FileInterceptor('picture', {
    limits: { fileSize: UPLOAD_CUT_BYTES, files: 1, fields: 6, fieldSize: 16 * 1024 },
  });

export type Upload = { buffer: Buffer } | undefined;
