import { Injectable } from '@nestjs/common';
import { QUESTION_DRAFT_LIMITS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { QuestionDraftRepository } from '../infrastructure/question-draft.repository.js';

/** Run by the worker every day (M10.3a, D121): deletes drafts nobody accepted in 7 days. */
@Injectable()
export class QuestionDraftKeeper {
  constructor(
    private readonly database: DatabaseService,
    private readonly drafts: QuestionDraftRepository,
  ) {}

  /** Returns how many were deleted. */
  async run(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - QUESTION_DRAFT_LIMITS.keptDays * 86_400_000);
    return this.database.transaction((tx) => this.drafts.removeBefore(tx, before), {
      platformAdmin: true,
    });
  }
}
