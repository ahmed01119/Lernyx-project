import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { StaffService } from './application/staff.service.js';
import { StudentDevicesService, SupervisionService } from './application/supervision.service.js';
import { TeacherApplicationService } from './application/teacher-application.service.js';
import { WorkspaceAccessService } from './application/workspace-access.service.js';
import { MyWorkspacesController } from './interface/my-workspaces.controller.js';
import { TeacherApplicationController } from './interface/teacher-application.controller.js';
import { WorkspaceController } from './interface/workspace.controller.js';
import { WorkspaceGuard } from './interface/workspace.guard.js';

// Workspaces module (section 7.1): teacher onboarding, staff, roles, invitations, supervision.
// The repository and the staff-roles lookup come from the global StaffRolesModule.
@Module({
  imports: [AdminModule, IdentityModule],
  controllers: [TeacherApplicationController, MyWorkspacesController, WorkspaceController],
  providers: [
    TeacherApplicationService,
    StaffService,
    SupervisionService,
    StudentDevicesService,
    WorkspaceAccessService,
    WorkspaceGuard,
  ],
  // Later modules guard their own workspace routes with WorkspaceGuard.
  exports: [WorkspaceAccessService, WorkspaceGuard],
})
export class WorkspacesModule {}
