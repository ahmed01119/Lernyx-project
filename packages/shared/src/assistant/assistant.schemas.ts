import { z } from 'zod';

// The student's assistant (M10.4, D122): AI that explains one lesson to a student. M10.4a holds
// what comes first: a parent's leave, the owner's switches, and the text each lesson is
// explained from.

export const ASSISTANT_LIMITS = {
  /** Letters of the text a lesson is explained from. */
  text: 8000,
} as const;

/**
 * The words a parent agrees to (`family.assistant` in the web app). Raise it when what is sent, to
 * whom, or who reads it changes: leave given to older words then no longer counts.
 */
export const ASSISTANT_CONSENT_VERSION = 1;

/** Turning it on says both things aloud; turning it off asks nothing. */
export const assistantConsentSchema = z.discriminatedUnion('on', [
  z.object({
    on: z.literal(true),
    /** They are the student's guardian. */
    guardian: z.literal(true, 'REQUIRED'),
    /** The student is 15 or older. */
    age: z.literal(true, 'REQUIRED'),
    version: z.literal(ASSISTANT_CONSENT_VERSION, 'INVALID'),
  }),
  z.object({ on: z.literal(false) }),
]);

export const assistantSwitchSchema = z.object({ enabled: z.boolean('INVALID') });

export const assistantStopSchema = z.object({ stopped: z.boolean('INVALID') });

export const saveLessonTextSchema = z.object({
  version: z.number().int().min(1),
  /** Empty: the assistant is not offered on the lesson. */
  body: z.string().trim().max(ASSISTANT_LIMITS.text, 'TOO_LONG'),
});

// ---- Responses ----

/** A child's assistant as a parent sees it. */
export interface ChildAssistant {
  /** Lernova opened it. */
  available: boolean;
  /** The student's grade is one it is for: secondary. False too while no grade is picked. */
  gradeFits: boolean;
  on: boolean;
  /** Since when, and whether this parent turned it on or the other one did. Null while off. */
  since: string | null;
  mine: boolean;
}

export interface AssistantState {
  available: boolean;
  /** The owner turned it on. */
  enabled: boolean;
}

/** For one student of the workspace. */
export interface StudentAssistantState extends AssistantState {
  /** The owner stopped it for this student. */
  stopped: boolean;
}

export interface LessonText extends AssistantState {
  body: string;
  updatedAt: string | null;
  /** Who wrote it last. */
  by: string | null;
}
