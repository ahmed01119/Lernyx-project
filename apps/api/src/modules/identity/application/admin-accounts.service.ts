import { HttpStatus, Injectable } from '@nestjs/common';
import type { AdminAccount, Identifier } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { IdentityRepository } from '../infrastructure/identity.repository.js';
import { AccountDirectory } from './account-directory.js';

/** The Super Admin finds an account and removes a device from it (D20). */
@Injectable()
export class AdminAccountsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: IdentityRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
  ) {}

  async find(identifier: Identifier): Promise<AdminAccount> {
    return this.database.transaction(async (tx) => {
      const user = await this.repo.findUserByIdentifier(tx, identifier);
      if (!user) throw new AppError('AUTH_ACCOUNT_NOT_FOUND', HttpStatus.NOT_FOUND);
      return {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        devices: await this.accounts.listDevices(tx, user.id),
      };
    });
  }

  async removeDevice(userId: string, deviceId: string): Promise<void> {
    // AdminGuard guarantees a signed-in admin.
    const adminId = requestContext.get()!.userId!;
    await this.database.transaction(async (tx) => {
      if (!(await this.accounts.removeDevice(tx, userId, deviceId, adminId))) {
        throw new AppError('DEVICE_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.audit.record(tx, {
        action: 'user.device.remove',
        entityType: 'user_device',
        entityId: deviceId,
        after: { userId },
      });
    });
  }
}
