import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from '../config/config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AccountKeeper } from '../modules/identity/application/account-keeper.js';
import { StaffRolesModule } from '../modules/workspaces/staff-roles.module.js';
import { AccountErasureModule } from '../worker/account-erasure.module.js';

@Module({ imports: [ConfigModule, DatabaseModule, StaffRolesModule, AccountErasureModule] })
class EraseClosedModule {}

/**
 * Erases the accounts closed long enough ago, all of them, and ends (M12.2). Run after a backup is put
 * back and before the site opens (infra/deploy/restore.sh): people erased since that copy are in it.
 */
const app = await NestFactory.createApplicationContext(EraseClosedModule, {
  logger: ['error', 'warn'],
});
const keeper = app.get(AccountKeeper);
let erased = 0;
for (let done = await keeper.run(); done > 0; done = await keeper.run()) erased += done;
console.log(`Accounts erased again: ${erased}`);
await app.close();
