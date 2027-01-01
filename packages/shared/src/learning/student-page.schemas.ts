import { z } from 'zod';
import type { AccessGrant } from '../commerce/access.schemas.js';

// The student's page (M4.4b, D94): everything about one student with this teacher in one place,
// and the team's private notes about them.

/** One course the student holds or held, with how far they got. */
export interface StudentCourse {
  grant: AccessGrant;
  /** Lessons out now with a ready video or file, and those the student finished. */
  lessons: number;
  finished: number;
  lastWatchedAt: string | null;
}

export interface StudentPage {
  student: { id: string; name: string; phone: string | null; email: string | null };
  courses: StudentCourse[];
  /** Books: their grants only. */
  books: AccessGrant[];
  lastWatchedAt: string | null;
}

export const STUDENT_NOTE_LIMITS = {
  /** Characters in one note. */
  body: 2000,
  /** Notes kept per student and teacher. */
  perStudent: 200,
} as const;

export interface StudentNote {
  id: string;
  body: string;
  pinned: boolean;
  author: { id: string; name: string };
  createdAt: string;
  /** Set once the author changed the words. */
  editedAt: string | null;
}

export const studentNoteSchema = z.object({
  body: z.string().trim().min(1, 'REQUIRED').max(STUDENT_NOTE_LIMITS.body, 'TOO_LONG'),
});

export const studentNotePinSchema = z.object({ pinned: z.boolean() });
