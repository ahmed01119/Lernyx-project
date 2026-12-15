import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PlatformController } from './platform.controller.js';

// Super Admin overview across modules (dashboard numbers, platform audit log). It only reads,
// through the public services of the other modules; WorkspacesRepository comes from the
// global StaffRolesModule.
@Module({
  imports: [AdminModule, IdentityModule],
  controllers: [PlatformController],
})
export class PlatformModule {}
