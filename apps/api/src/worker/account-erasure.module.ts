import { Module } from '@nestjs/common';
import { AuditLogWriter } from '../modules/admin/infrastructure/audit-log.writer.js';
import { CenterErasure } from '../modules/centers/infrastructure/center.erasure.js';
import { CommerceErasure } from '../modules/commerce/infrastructure/commerce.erasure.js';
import { FamilyErasure } from '../modules/family/infrastructure/family.erasure.js';
import { NotificationErasure } from '../modules/notifications/infrastructure/notification.erasure.js';
import { WatchingErasure } from '../modules/content/infrastructure/watching.erasure.js';
import { WorkspaceErasure } from '../modules/workspaces/infrastructure/workspace.erasure.js';
import { AccountKeeper } from '../modules/identity/application/account-keeper.js';
import {
  PERSONAL_DATA_HOLDERS,
  type PersonalDataHolder,
} from '../modules/identity/application/personal-data.port.js';
import { IdentityRepository } from '../modules/identity/infrastructure/identity.repository.js';

const HOLDERS = [
  CommerceErasure,
  FamilyErasure,
  NotificationErasure,
  WorkspaceErasure,
  CenterErasure,
  WatchingErasure,
];

/**
 * Erasing closed accounts (M11.2): the keeper, and everyone who keeps something of a person. Used by
 * the worker every hour, and once after a backup is put back (cli/erase-closed.ts).
 */
@Module({
  providers: [
    IdentityRepository,
    AuditLogWriter,
    AccountKeeper,
    ...HOLDERS,
    {
      provide: PERSONAL_DATA_HOLDERS,
      inject: HOLDERS,
      useFactory: (...holders: PersonalDataHolder[]) => holders,
    },
  ],
  exports: [AccountKeeper],
})
export class AccountErasureModule {}
