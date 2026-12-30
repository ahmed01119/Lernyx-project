import { Injectable } from '@nestjs/common';
import { INSTALLMENT_GRACE_DAYS, INSTALLMENT_NOTICE_DAYS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { addDays } from '../domain/access-terms.js';
import { InstallmentRepository } from '../infrastructure/installment.repository.js';

const PART = { COURSE: 'c', BOOK: 'b', BUNDLE: 'p' } as const;

/**
 * Run by the worker (M8.3): tells a student a part is due in a few days, and again once its day
 * has passed, before access stops. Each once per part and day; nobody whose receipt waits.
 */
@Injectable()
export class InstallmentWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: InstallmentRepository,
    private readonly notifier: Notifier,
  ) {}

  async run(): Promise<number> {
    // Across workspaces: the worker reads in the platform scope.
    return this.database.transaction(
      async (tx) => {
        const due = await this.repo.dueAround(tx, INSTALLMENT_NOTICE_DAYS, INSTALLMENT_GRACE_DAYS);
        for (const p of due) {
          await this.notifier.notify(tx, [p.studentUserId], p.workspaceId, {
            kind: p.late ? 'INSTALLMENT_LATE' : 'INSTALLMENT_DUE',
            params: {
              title: p.title,
              part: p.no,
              parts: p.parts,
              pounds: p.amountPiasters / 100,
              // The day it is due, or the last day of access.
              endsOn: p.late ? addDays(p.dueOn, INSTALLMENT_GRACE_DAYS) : p.dueOn,
            },
            link: `/learn/pay/{slug}/${PART[p.kind]}/${p.targetId}`,
            dedupeKey: `installment:${p.id}:${p.dueOn}:${p.late ? 'late' : 'due'}`,
          });
        }
        return due.length;
      },
      { platformAdmin: true },
    );
  }
}
