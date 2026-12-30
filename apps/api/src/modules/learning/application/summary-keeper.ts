import { Injectable } from '@nestjs/common';
import { PERFORMANCE_LIMITS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { SummaryRepository } from '../infrastructure/summary.repository.js';

/** Run by the worker every day (M10.2, D120): deletes students' summaries after 90 days. */
@Injectable()
export class SummaryKeeper {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: SummaryRepository,
  ) {}

  /** Returns how many were deleted. */
  async run(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - PERFORMANCE_LIMITS.keptDays * 86_400_000);
    return this.database.transaction((tx) => this.repo.removeBefore(tx, before), {
      platformAdmin: true,
    });
  }
}
