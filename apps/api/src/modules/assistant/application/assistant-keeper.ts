import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { ConversationRepository } from '../infrastructure/conversation.repository.js';

/**
 * Run by the worker every hour (M10.4b, D122): deletes conversations with the assistant after 90
 * days, or once the parent turned it off.
 */
@Injectable()
export class AssistantKeeper {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ConversationRepository,
  ) {}

  /** Returns how many were deleted. */
  async run(now = new Date()): Promise<number> {
    return this.database.transaction((tx) => this.repo.removeOld(tx, now), {
      platformAdmin: true,
    });
  }
}
