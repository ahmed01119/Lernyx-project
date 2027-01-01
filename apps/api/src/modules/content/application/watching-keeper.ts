import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { LearningRepository } from '../infrastructure/learning.repository.js';

const BATCH = 5000;
const MAX_BATCHES = 200;

/**
 * Run by the worker every day (M11.6, D125, SEC2): deletes the times videos were played, with
 * their addresses and browsers, after 12 months. Progress in lessons stays.
 */
@Injectable()
export class WatchingKeeper {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: LearningRepository,
  ) {}

  /** Returns how many were deleted. What a very long list leaves waits for the next day. */
  async run(batch = BATCH): Promise<number> {
    let done = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const deleted = await this.database.transaction(
        (tx) => this.repo.removeOldWatchSessions(tx, batch),
        { platformAdmin: true },
      );
      done += deleted;
      if (deleted < batch) break;
    }
    return done;
  }
}
