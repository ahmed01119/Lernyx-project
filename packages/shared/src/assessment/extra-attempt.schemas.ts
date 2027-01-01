import { z } from 'zod';

// Extra attempts for one student (M4.4b, D94): more tries at an exam than its settings allow,
// with a reason, and a closing time of their own when the exam has closed.

export const EXTRA_ATTEMPT_LIMITS = {
  /** Attempts in one grant. */
  perGrant: 5,
  /** Extra attempts one student may have at one exam, all grants together. */
  perExam: 10,
  /** Characters in the reason. */
  reason: 300,
} as const;

export const extraAttemptSchema = z.object({
  studentId: z.uuid('INVALID'),
  attempts: z.number().int().min(1).max(EXTRA_ATTEMPT_LIMITS.perGrant),
  /** The student's own closing time; needed once the exam has closed. Within 90 days. */
  closesAt: z.iso
    .datetime({ offset: true, error: 'INVALID' })
    .refine((at) => {
      const t = Date.parse(at);
      return t > Date.now() && t < Date.now() + 90 * 86_400_000;
    }, 'INVALID')
    .nullable()
    .default(null),
  reason: z.string().trim().min(1, 'REQUIRED').max(EXTRA_ATTEMPT_LIMITS.reason, 'TOO_LONG'),
});
export type ExtraAttemptInput = z.input<typeof extraAttemptSchema>;

export interface ExtraAttempt {
  id: string;
  exam: { id: string; title: string; courseId: string };
  attempts: number;
  closesAt: string | null;
  reason: string;
  by: { id: string; name: string };
  createdAt: string;
}
