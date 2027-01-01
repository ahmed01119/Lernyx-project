import { z } from 'zod';

// Contracts of a center's teachers (M5.2, D97). A teacher is a member of the center with their
// subjects and grades; they may teach in several centers and keep their own workspace (R2).

const ids = z
  .array(z.uuid('INVALID'))
  .max(20, 'TOO_MANY')
  .transform((list) => [...new Set(list)]);

export const teacherProfileSchema = z.object({
  subjectIds: ids,
  gradeLevelIds: ids,
});

export const teacherInvitationSchema = teacherProfileSchema.extend({
  email: z
    .email('INVALID')
    .max(254)
    .transform((e) => e.toLowerCase()),
});
export type TeacherInvitationRequest = z.input<typeof teacherInvitationSchema>;

/** The teachers linked to a center's course (R3); the course stays the center's. */
export const courseTeachersSchema = z.object({
  teacherUserIds: z
    .array(z.uuid('INVALID'))
    .max(20, 'TOO_MANY')
    .transform((list) => [...new Set(list)]),
});

// ---- Responses ----

export type CenterTeacherStatus = 'INVITED' | 'ACTIVE' | 'SUSPENDED';

export interface CenterTeacher {
  /** Null while invited. */
  memberId: string | null;
  /** Set while invited. */
  invitationId: string | null;
  userId: string | null;
  fullName: string | null;
  email: string | null;
  status: CenterTeacherStatus;
  subjectIds: string[];
  gradeLevelIds: string[];
  courseCount: number;
  /** Joined, suspended, or invited (with the invitation's expiry). */
  joinedAt: string | null;
  suspendedAt: string | null;
  invitedAt: string | null;
  expiresAt: string | null;
}

export interface TeacherList {
  teachers: CenterTeacher[];
  /** Active and invited teachers against the plan's limit; suspended ones do not count. */
  usage: { used: number; limit: number };
}

export interface TeacherDetail extends CenterTeacher {
  courses: { id: string; title: string; status: string }[];
}

/** A course's teacher, as the editor and the student pages show them. */
export interface CourseTeacher {
  userId: string;
  fullName: string;
}
