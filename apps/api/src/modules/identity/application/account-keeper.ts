import { Inject, Injectable, Logger } from '@nestjs/common';
import { ACCOUNT_CLOSURE_DAYS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { IdentityRepository } from '../infrastructure/identity.repository.js';
import { PERSONAL_DATA_HOLDERS, type PersonalDataHolder } from './personal-data.port.js';
import { STAFF_ROLES_LOOKUP, type StaffRolesLookup } from './staff-roles.port.js';

const MAX_A_RUN = 200;

/**
 * Run by the worker every hour (M11.2, D124, SEC2): erases the accounts their owners closed
 * `ACCOUNT_CLOSURE_DAYS` ago. Each one is a transaction of its own, all or nothing.
 */
@Injectable()
export class AccountKeeper {
  private readonly logger = new Logger(AccountKeeper.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: IdentityRepository,
    private readonly audit: AuditLogWriter,
    @Inject(STAFF_ROLES_LOOKUP) private readonly staffRoles: StaffRolesLookup,
    @Inject(PERSONAL_DATA_HOLDERS) private readonly holders: PersonalDataHolder[],
  ) {}

  /** Returns how many were erased. */
  async run(now = new Date()): Promise<number> {
    const limit = new Date(now.getTime() - ACCOUNT_CLOSURE_DAYS * 86_400_000);
    const due = await this.database.transaction((tx) =>
      this.repo.closedBefore(tx, limit, MAX_A_RUN),
    );
    let done = 0;
    for (const id of due) {
      try {
        if (await this.erase(id, limit)) done++;
      } catch (error) {
        // One that fails is tried again in an hour and does not hold up the others.
        this.logger.error(`Account ${id} not erased: ${String(error)}`);
      }
    }
    return done;
  }

  private erase(id: string, limit: Date): Promise<boolean> {
    return this.database.transaction(
      async (tx) => {
        const user = await this.repo.findUserById(tx, id, true);
        // They came back a moment ago.
        if (!user?.closedAt || user.closedAt >= limit) return false;
        // Their students paid for what is in it.
        if (await this.staffRoles.ownsWorkspace(tx, id)) return false;
        const { fullName, phone, email } = user;
        for (const holder of this.holders) {
          await holder.erase(tx, { id, fullName, phone, email });
        }
        await this.repo.erase(tx, id);
        await this.audit.record(tx, {
          action: 'user.erase',
          entityType: 'user',
          entityId: id,
          actorType: 'SYSTEM',
        });
        return true;
      },
      { platformAdmin: true },
    );
  }
}
