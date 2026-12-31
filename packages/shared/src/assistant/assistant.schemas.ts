import { z } from 'zod';

// The student's assistant (M10.4, D122): AI that explains one lesson to a student. M10.4a holds
// what comes first: a parent's leave, the owner's switches, and the text each lesson is
// explained from. M10.4b is the assistant itself.

export const ASSISTANT_LIMITS = {
  /** Letters of the text a lesson is explained from. */
  text: 8000,
  /** Letters of one question. */
  question: 500,
  /** For one student in a day, with all teachers together. */
  perDay: 10,
  /** Questions in one conversation. */
  perConversation: 10,
  /** For one workspace. */
  perMonth: 300,
  /** Days a conversation is kept, and one closed for the student's safety. */
  keptDays: 90,
  keptDaysConcern: 365,
  /** Letters of Lernova's note on a case. */
  note: 2000,
  /** The days a parent sees a count of. */
  usedDays: 30,
} as const;

/** Egypt's child helpline, shown when a student writes of danger. */
export const CHILD_HELPLINE = '16000';

export const ASSISTANT_PAGE_SIZE = 20;

/** Why a conversation was closed for the student's safety. */
export const ASSISTANT_CONCERNS = ['ABUSE', 'SELF_HARM', 'DANGER', 'SEXUAL'] as const;
export type AssistantConcern = (typeof ASSISTANT_CONCERNS)[number];

/**
 * Whom the student speaks of when they write of danger (D123). TEAM: the teacher or somebody on
 * the team. OUTSIDE: clearly somebody else. NOBODY: only of themselves.
 */
export const ASSISTANT_WHO = ['NOBODY', 'OUTSIDE', 'TEAM', 'UNCLEAR'] as const;
export type AssistantWho = (typeof ASSISTANT_WHO)[number];

/**
 * What a question came to. Only ANSWERED has words written by AI: for the others the student sees
 * ours. OFF_TOPIC: not about the lesson. TEAM: for the team to answer (dates, prices, marks...).
 */
export const ASSISTANT_OUTCOMES = ['ANSWERED', 'OFF_TOPIC', 'TEAM', 'CONCERN'] as const;
export type AssistantOutcome = (typeof ASSISTANT_OUTCOMES)[number];

export const ASSISTANT_REPORTS = ['WRONG', 'UNSUITABLE'] as const;
export type AssistantReport = (typeof ASSISTANT_REPORTS)[number];

/**
 * The words a parent agrees to (`family.assistant` in the web app). Raise it when what is sent, to
 * whom, or who reads it changes: leave given to older words then no longer counts.
 */
export const ASSISTANT_CONSENT_VERSION = 2;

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

export const askAssistantSchema = z.object({
  /** Null starts a new conversation. */
  conversationId: z.uuid('INVALID').nullable(),
  body: z.string().trim().min(1, 'REQUIRED').max(ASSISTANT_LIMITS.question, 'TOO_LONG'),
});
export type AskAssistant = z.infer<typeof askAssistantSchema>;

export const reportAssistantSchema = z.object({ report: z.enum(ASSISTANT_REPORTS, 'INVALID') });

export const ASSISTANT_TABS = ['ALL', 'CONCERN', 'REPORTED'] as const;
export type AssistantTab = (typeof ASSISTANT_TABS)[number];

export const assistantQueueSchema = z.object({
  tab: z.enum(ASSISTANT_TABS).default('ALL'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const SAFETY_TABS = ['NEW', 'HANDLED'] as const;
export type SafetyTab = (typeof SAFETY_TABS)[number];

export const safetyQueueSchema = z.object({
  tab: z.enum(SAFETY_TABS).default('NEW'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const handleSafetySchema = z.object({
  note: z.string().trim().min(1, 'REQUIRED').max(ASSISTANT_LIMITS.note, 'TOO_LONG'),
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
  /** Questions asked in the last `usedDays`; never their words. */
  used: number;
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

/** A question to the assistant and what came back. */
export interface AssistantQuestion {
  id: string;
  body: string;
  outcome: AssistantOutcome;
  /** Explained from the lesson's text; empty when all of it is `added`. */
  answer: string;
  /** What the assistant added of its own knowledge, shown apart. */
  added: string;
  /** Worded like a question of an exam or an assignment: the idea was explained, not the answer. */
  examLike: boolean;
  reported: AssistantReport | null;
  /** The help request it was passed to the team as. */
  ticketId: string | null;
  at: string;
}

export interface AssistantConversation {
  id: string;
  questions: AssistantQuestion[];
  /** Closed for the student's safety: they see our words and the helpline. */
  concern: AssistantConcern | null;
  /** The owner knows of it too, not Lernova alone (D123). */
  ownerTold: boolean;
}

/**
 * The assistant on a lesson, for the student. HIDDEN: not offered here. NEEDS_PARENT: all that is
 * missing is a parent's leave. EXAM: closed while they have an exam open with this teacher.
 */
export interface LessonAssistant {
  state: 'HIDDEN' | 'NEEDS_PARENT' | 'EXAM' | 'OPEN';
  leftToday: number;
  /** The latest one on this lesson. */
  conversation: AssistantConversation | null;
}

/** A conversation as the team reads it. */
export interface TeamConversationSummary {
  id: string;
  student: { id: string; name: string };
  courseTitle: string;
  lessonTitle: string;
  /** The start of the first question. */
  preview: string;
  questions: number;
  reported: number;
  concern: AssistantConcern | null;
  lastAt: string;
}

export interface TeamConversationPage {
  available: boolean;
  data: TeamConversationSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TeamConversation extends TeamConversationSummary {
  thread: AssistantQuestion[];
}

/** A conversation closed for a student's safety, as Lernova reads it (D123). */
export interface SafetyCaseSummary extends TeamConversationSummary {
  concern: AssistantConcern;
  workspace: { id: string; name: string };
  /** The owner and the team do not know of it. */
  held: boolean;
  handledAt: string | null;
}

export interface SafetyCasePage {
  data: SafetyCaseSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SafetyCase extends SafetyCaseSummary {
  thread: AssistantQuestion[];
  /** What Lernova did; never shown to the workspace. */
  note: string;
  handledBy: string | null;
}
