import { z } from 'zod';
import type { LessonKind } from '../content/content.schemas.js';

// Watching lessons and progress (M1.5). Progress counts what was actually watched: the video is
// cut into short pieces, and a piece counts once however often it is watched or skipped over.

/** Length of one progress piece. */
export const PROGRESS_PIECE_SECONDS = 5;
/** Share of a lesson's video that must be watched for the lesson to count as done. */
export const COMPLETE_RATIO = 0.9;
/** How often the player reports while playing. */
export const HEARTBEAT_SECONDS = 15;
/** Without a report for this long, a video no longer counts as playing (SEC1). */
export const STREAM_IDLE_SECONDS = 45;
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
  /** An exam (M3.2) or an assignment (M3.5) opens on its own page. */
  kind: LessonKind;
  title: string;
  isFreePreview: boolean;
  /** This viewer may open it now (free lessons until purchases arrive in M2; staff: all). */
  canWatch: boolean;
  percent: number;
  /** A lesson watched to 90% or marked finished; an exam submitted, and passed if it has a pass mark. */
  completed: boolean;
  /** The course keeps a fixed order and something before this item is not finished yet (M3.4). */
  orderLocked: boolean;
}

/** What must be finished before an item opens, in a course with a fixed order (M3.4, D88). */
export interface OrderStep {
  id: string;
  kind: LessonKind;
  title: string;
}

export interface LearnUnit {
  id: string;
  title: string;
  lessons: LearnLessonItem[];
}

/** An exam shown in the lesson after one of its videos (M3.4b). */
export interface LearnExamAfter {
  id: string;
  title: string;
  completed: boolean;
  orderLocked: boolean;
}

export interface LearnVideo {
  id: string;
  fileName: string;
  durationSeconds: number;
  percent: number;
  positionSeconds: number;
  /** A fixed order: an exam after an earlier video is not finished yet (M3.4b). */
  orderLocked: boolean;
  /** What to finish before this video opens, else null. */
  waitsFor: OrderStep | null;
  /** Exams the teacher placed after this video. */
  examsAfter: LearnExamAfter[];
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
  /** The course keeps a fixed order (M3.4); the team is never held back. */
  fixedOrder: boolean;
}

export interface PlayTicket {
  url: string;
  /** In several qualities (HLS), once that copy is made; `url` if it does not open. */
  streamUrl: string | null;
  sessionId: string;
  durationSeconds: number;
  /** Where to offer to continue from; 0 for the start. */
  resumeAt: number;
  /** Text drawn over the video when the workspace turned the watermark on (D10), else null. */
  watermark: string | null;
}

export interface HeartbeatResult {
  videoPercent: number;
  lessonPercent: number;
  lessonCompleted: boolean;
  /** The account plays another video now and the teacher allows one at a time (SEC1). */
  takenOver: boolean;
}

export interface FileLink {
  url: string;
}

// ---- M1.5b ----

/** How often the watermark moves to another place over the video. */
export const WATERMARK_MOVE_SECONDS = 20;

/**
 * The watermark text (approved: the student's name and the last 4 digits of their number). An
 * account with no number shows the start of its email instead, so a leaked recording still names it.
 */
export function watermarkText(
  fullName: string,
  phone: string | null,
  email: string | null,
): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length >= 4) return `${fullName} · ${digits.slice(-4)}`;
  if (email) {
    const [local = '', domain = ''] = email.split('@');
    return `${fullName} · ${local.slice(0, 3)}***@${domain}`;
  }
  return fullName;
}

/** The workspace's protection settings: the mark (D10), and one video at a time (SEC1). */
export const videoSettingsSchema = z.object({ watermark: z.boolean(), singleStream: z.boolean() });
export type VideoSettings = z.infer<typeof videoSettingsSchema>;

/** Students who opened and who finished each lesson of a course (the team is not counted). */
export interface LessonWatchStats {
  lessonId: string;
  watchers: number;
  completed: number;
}

/** "Continue where you stopped" on the student home. */
export interface ContinueItem {
  teacher: { slug: string; name: string };
  course: { id: string; title: string };
  lesson: { id: string; title: string; percent: number };
  /** Lessons done and lessons the student can open in the course. */
  done: number;
  total: number;
  updatedAt: string;
}

// ---- M2.4a ----

/**
 * - `OPEN`: the student can use it now.
 * - `SOON`: held, but it opens to students on `opensAt`.
 * - `UNAVAILABLE`: held, but the teacher does not show it now.
 * - `ENDED`: its last day passed.
 */
export type LibraryState = 'OPEN' | 'SOON' | 'UNAVAILABLE' | 'ENDED';

/** A course or book the student holds, or held, with any teacher. */
export interface LibraryItem {
  kind: 'COURSE' | 'BOOK';
  id: string;
  title: string;
  coverUrl: string | null;
  teacher: { slug: string; name: string };
  state: LibraryState;
  /** The last day of access; null when it never ends. */
  endsOn: string | null;
  opensAt: string | null;
  /** It has a public page now, where it can be renewed. */
  onPage: boolean;
  /** Courses: lessons done, and lessons the student can open. */
  progress: { done: number; total: number } | null;
  /** Books: the page the student stopped at, and how many there are; null until they start. */
  reading: { page: number; pages: number } | null;
  /** Books with more than one edition (M9.2): the one they read, and whether a newer one is out. */
  edition: { number: number; label: string | null; newer: boolean } | null;
  /** The lesson to open next: where they stopped, or the first one. Only while `OPEN`. */
  next: { id: string; title: string; percent: number } | null;
  /** Courses: the stars this student gave, or null (M2.4c). */
  stars: number | null;
}
