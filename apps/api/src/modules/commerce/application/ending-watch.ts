import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { targetLink } from './target-link.js';

/** Days before the last one that a student hears their access is ending. */
export const ENDING_NOTICE_DAYS = 3;

/**
 * Run by the worker (M4.2): tells each student, once per last day, that a course or book is
 * about to close for them, so they can renew in time. Running it again tells nobody twice.
 */
@Injectable()
export class EndingWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessRepository,
    private readonly notifier: Notifier,
  ) {}

  async run(): Promise<number> {
    // Across workspaces: the worker reads in the platform scope.
    return this.database.transaction(
      async (tx) => {
        const rows = await this.access.endingWithin(tx, ENDING_NOTICE_DAYS);
        for (const { grant, courseTitle, bookTitle } of rows) {
          const target = { kind: grant.kind, id: (grant.courseId ?? grant.bookId)! };
          await this.notifier.notify(tx, [grant.studentUserId], grant.workspaceId, {
            kind: 'ACCESS_ENDING',
            params: { title: courseTitle ?? bookTitle ?? '', endsOn: grant.endsOn },
            link: targetLink(target),
            dedupeKey: `ending:${grant.id}:${grant.endsOn}`,
          });
        }
        return rows.length;
      },
      { platformAdmin: true },
    );
  }
}
