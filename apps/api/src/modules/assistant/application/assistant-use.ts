import { Injectable } from '@nestjs/common';
import { ASSISTANT_LIMITS } from '@edu/shared';
import { and, count, eq, gt } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { assistantQuestions } from '../infrastructure/assistant.schema.js';

/** How much a student uses the assistant, for their parent (section 7.1): a count, no words. */
@Injectable()
export class AssistantUse {
  /** With every teacher. Run in the student's scope. */
  async recent(tx: Tx, studentUserId: string, now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - ASSISTANT_LIMITS.usedDays * 86_400_000);
    const [row] = await tx
      .select({ n: count() })
      .from(assistantQuestions)
      .where(
        and(
          eq(assistantQuestions.studentUserId, studentUserId),
          gt(assistantQuestions.createdAt, since),
        ),
      );
    return row?.n ?? 0;
  }
}
