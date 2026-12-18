import { z } from 'zod';

// Watching lessons and progress (M1.5). Progress counts what was actually watched: the video is
// cut into short pieces, and a piece counts once however often it is watched or skipped over.

/** Length of one progress piece. */
export const PROGRESS_PIECE_SECONDS = 5;
/** Share of a lesson's video that must be watched for the lesson to count as done. */
export const COMPLETE_RATIO = 0.9;
/** How often the player reports while playing. */
export const HEARTBEAT_SECONDS = 15;
/** Fastest playback speed offered; reports cannot claim more watching than this allows. */
export const MAX_PLAYBACK_RATE = 2;

/** A stretch of the video played without a jump, in seconds from the start. */
export const watchedRangeSchema = z
  .tuple([z.number().min(0).max(86_400), z.number().min(0).max(86_400)])
  .refine(([start, end]) => end >= start, 'INVALID');

export const heartbeatSchema = z.object({
  positionSeconds: z.number().min(0).max(86_400),
  ranges: z.array(watchedRangeSchema).max(60),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

/** Number of pieces of a video. */
export function pieceCount(durationSeconds: number): number {
  return Math.max(1, Math.ceil(durationSeconds / PROGRESS_PIECE_SECONDS));
}

/**
 * Marks the pieces these ranges cover, on a string of '0'/'1' (one character per piece). A piece
 * counts when a range covers at least half of it, so brushing past a piece does not count.
 */
export function markPieces(
  pieces: string,
  ranges: [number, number][],
  durationSeconds: number,
): string {
  const count = pieceCount(durationSeconds);
  const marks = pieces.padEnd(count, '0').slice(0, count).split('');
  for (const [rawStart, rawEnd] of ranges) {
    const start = Math.max(0, rawStart);
    const end = Math.min(durationSeconds, rawEnd);
    if (end <= start) continue;
    const first = Math.floor(start / PROGRESS_PIECE_SECONDS);
    const last = Math.min(count - 1, Math.floor((end - 0.001) / PROGRESS_PIECE_SECONDS));
    for (let i = first; i <= last; i++) {
      const pieceStart = i * PROGRESS_PIECE_SECONDS;
      const pieceEnd = Math.min(durationSeconds, pieceStart + PROGRESS_PIECE_SECONDS);
      const covered = Math.min(end, pieceEnd) - Math.max(start, pieceStart);
      if (covered >= (pieceEnd - pieceStart) / 2) marks[i] = '1';
    }
  }
  return marks.join('');
}

/** Seconds of video the marked pieces stand for. */
export function watchedSeconds(pieces: string, durationSeconds: number): number {
  let total = 0;
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i] === '1') {
      total += Math.min(PROGRESS_PIECE_SECONDS, durationSeconds - i * PROGRESS_PIECE_SECONDS);
    }
  }
  return Math.max(0, total);
}

/** Total length of the ranges, in seconds. */
export function rangesLength(ranges: [number, number][]): number {
  return ranges.reduce((sum, [start, end]) => sum + Math.max(0, end - start), 0);
}

/** Whole percent, 0–100. */
export const percentOf = (part: number, whole: number): number =>
  whole > 0 ? Math.min(100, Math.floor((part / whole) * 100)) : 0;

// ---- Answers ----

export interface LearnLessonItem {
  id: string;
  title: string;
  isFreePreview: boolean;
  /** This viewer may open it now (free lessons until purchases arrive in M2; staff: all). */
  canWatch: boolean;
  percent: number;
  completed: boolean;
}

export interface LearnUnit {
  id: string;
  title: string;
  lessons: LearnLessonItem[];
}

export interface LearnVideo {
  id: string;
  fileName: string;
  durationSeconds: number;
  percent: number;
  positionSeconds: number;
}

export interface LearnDocument {
  id: string;
  fileName: string;
  sizeBytes: number;
}

/** Everything the lesson page shows. */
export interface LearnLesson {
  course: { id: string; title: string; teacher: { slug: string; name: string } };
  lesson: {
    id: string;
    title: string;
    description: string | null;
    unitTitle: string;
    percent: number;
    completed: boolean;
  };
  videos: LearnVideo[];
  documents: LearnDocument[];
  outline: LearnUnit[];
  previousId: string | null;
  nextId: string | null;
  /** The viewer is on the teacher's team: watching is not counted. */
  preview: boolean;
}

export interface PlayTicket {
  url: string;
  sessionId: string;
  durationSeconds: number;
  /** Where to offer to continue from; 0 for the start. */
  resumeAt: number;
}

export interface HeartbeatResult {
  videoPercent: number;
  lessonPercent: number;
  lessonCompleted: boolean;
}

export interface FileLink {
  url: string;
}
