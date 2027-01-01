import { z } from 'zod';

// Replies to help requests drafted with AI (M10.3b, D121). The draft lands in the reply box of
// whoever asked for it; only they send it.

export const REPLY_DRAFT_LIMITS = {
  /** Drafts of one workspace in a month. */
  perMonth: 100,
} as const;

/** What the draft leaves for the team to fill in. A reply is not sent while it holds one. */
export const REPLY_GAP = '[…]';

export const replyDraftsSwitchSchema = z.object({ enabled: z.boolean() });

// ---- Responses ----

export interface ReplyDraftsState {
  /** The platform has AI set up. */
  available: boolean;
  /** The owner turned it on. */
  enabled: boolean;
  /** Drafts left this month for the workspace. */
  left: number;
}

export interface ReplyDraft {
  /** May hold `REPLY_GAP`, and the name tokens of a saved reply. */
  body: string;
  /** It explains the subject with what AI knows, not only with what the team wrote. */
  ownKnowledge: boolean;
  /** The request has a picture, which AI is not sent. */
  unseenPicture: boolean;
  /** The request is about one question of an exam, whose words AI is not sent. */
  unseenQuestion: boolean;
  left: number;
}
