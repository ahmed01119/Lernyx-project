import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { FollowupRepository } from '../infrastructure/followup.repository.js';

/** Calls handled per run; the next run takes the rest. */
const BATCH = 500;

/**
 * Run by the worker every hour (M4.4a): when the next call a member set for a student is due,
 * that member hears about it once. The student also moves to the top of the follow-up list.
 */
@Injectable()
export class FollowupWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FollowupRepository,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
  ) {}

  async run(): Promise<number> {
    // Across workspaces: the worker reads in the platform scope.
    return this.database.transaction(
      async (tx) => {
        const due = await this.repo.dueUntold(tx, BATCH);
        const names = await this.accounts.findMany(
          tx,
          due.map((d) => d.studentUserId),
        );
        for (const d of due) {
          const to = d.nextForUserId ?? d.holderUserId;
          if (!to) continue;
          await this.notifier.notify(tx, [to], d.workspaceId, {
            kind: 'FOLLOWUP_DUE',
            params: { student: names.get(d.studentUserId)?.fullName ?? '' },
            link: '/w/{slug}/followup',
            dedupeKey: `followup-due:${d.workspaceId}:${d.studentUserId}:${d.nextAt!.getTime()}`,
          });
        }
        await this.repo.markTold(tx, due);
        return due.length;
      },
      { platformAdmin: true },
    );
  }
}
