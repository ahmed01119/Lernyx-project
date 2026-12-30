import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { WeekMessageSettings } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WeekMessageRepository } from '../infrastructure/week-message.repository.js';
import { WEEK_SENDER, type WeekSender } from './week-sender.port.js';

/** The parent's choice to get the weekly summary on WhatsApp (M6.3): off until they turn it on. */
@Injectable()
export class WeekMessageSettingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WeekMessageRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    @Inject(WEEK_SENDER) private readonly sender: WeekSender,
  ) {}

  read(): Promise<WeekMessageSettings> {
    const userId = currentUserId();
    return this.database.transaction((tx) => this.of(tx, userId));
  }

  async set(on: boolean): Promise<WeekMessageSettings> {
    const userId = currentUserId();
    return this.database.transaction(async (tx) => {
      const now = await this.of(tx, userId);
      if (on && !now.available) throw new AppError('WHATSAPP_NOT_READY', HttpStatus.CONFLICT);
      if (on && !now.phone) throw new AppError('PHONE_REQUIRED', HttpStatus.CONFLICT);
      if (await this.repo.setWants(tx, userId, on)) {
        await this.audit.record(tx, {
          action: on ? 'family.week_messages.on' : 'family.week_messages.off',
          entityType: 'user',
          entityId: userId,
        });
      }
      return { ...now, on };
    });
  }

  private async of(tx: Tx, userId: string): Promise<WeekMessageSettings> {
    const account = await this.accounts.find(tx, userId);
    return {
      available: this.sender.ready,
      phone: account?.phoneVerified ? account.phone : null,
      on: await this.repo.wants(tx, userId),
    };
  }
}
