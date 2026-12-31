import type { AssistantQuestion } from '@edu/shared';
import type { AssistantQuestionRow } from '../infrastructure/assistant.schema.js';

export const toQuestion = (row: AssistantQuestionRow): AssistantQuestion => ({
  id: row.id,
  body: row.body,
  outcome: row.outcome,
  answer: row.answer,
  added: row.added,
  examLike: row.examLike,
  reported: row.reported,
  ticketId: row.ticketId,
  at: row.createdAt.toISOString(),
});
