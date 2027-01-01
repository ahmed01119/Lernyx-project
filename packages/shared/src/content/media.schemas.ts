import { z } from 'zod';

// Lesson media (M1.2, D77): videos and PDF files attached to lessons. Files go straight from the
// browser to storage in chunks (section 9.6); the API only opens the upload and checks the result.

export const MEDIA_KINDS = ['VIDEO', 'DOCUMENT'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MEDIA_STATUSES = ['UPLOADING', 'PROCESSING', 'READY', 'FAILED'] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

const MiB = 1024 * 1024;
export const GiB = 1024 * MiB;

/** What each kind accepts. The file's first bytes are checked too, not only its name. */
export const MEDIA_RULES: Record<
  MediaKind,
  { maxBytes: number; extensions: readonly string[]; contentTypes: readonly string[] }
> = {
  // Phones record MP4 (Android) and MOV (iPhone); both play in browsers when encoded in H.264.
  VIDEO: {
    maxBytes: 4 * GiB,
    extensions: ['.mp4', '.mov', '.m4v'],
    contentTypes: ['video/mp4', 'video/quicktime', 'video/x-m4v'],
  },
  DOCUMENT: { maxBytes: 100 * MiB, extensions: ['.pdf'], contentTypes: ['application/pdf'] },
};

/** Files per lesson, all kinds together. */
export const MEDIA_PER_LESSON = 20;

/** Size of each upload request. A failed chunk is sent again from where the upload stopped. */
export const UPLOAD_CHUNK_BYTES = 8 * MiB;

export function mediaKindOf(fileName: string): MediaKind | null {
  const name = fileName.toLowerCase();
  for (const kind of MEDIA_KINDS) {
    if (MEDIA_RULES[kind].extensions.some((ext) => name.endsWith(ext))) return kind;
  }
  return null;
}

export const createUploadSchema = z
  .object({
    kind: z.enum(MEDIA_KINDS, 'INVALID'),
    fileName: z.string().trim().min(1, 'REQUIRED').max(200, 'TOO_LONG'),
    sizeBytes: z.number().int().min(1, 'INVALID'),
  })
  .superRefine((value, ctx) => {
    if (mediaKindOf(value.fileName) !== value.kind) {
      ctx.addIssue({ code: 'custom', path: ['fileName'], message: 'FILE_TYPE_NOT_ALLOWED' });
    }
    if (value.sizeBytes > MEDIA_RULES[value.kind].maxBytes) {
      ctx.addIssue({ code: 'custom', path: ['sizeBytes'], message: 'FILE_TOO_LARGE' });
    }
  });

// ---- Responses ----

export interface MediaSummary {
  id: string;
  kind: MediaKind;
  status: MediaStatus;
  fileName: string;
  sizeBytes: number;
  /** Videos, once processed. */
  durationSeconds: number | null;
  createdAt: string;
}

export interface UploadTicket {
  media: MediaSummary;
  /** Where the chunks go: `PUT` with an `Upload-Offset` header; `GET` returns the bytes received. */
  uploadUrl: string;
  chunkBytes: number;
}

/** A short-lived address to play or open a file. */
export interface MediaUrl {
  url: string;
  /** A video in several qualities (HLS), once that copy is made; `url` if it does not open. */
  streamUrl: string | null;
  expiresAt: string;
}

export interface StorageUsage {
  usedBytes: number;
  limitBytes: number;
}
