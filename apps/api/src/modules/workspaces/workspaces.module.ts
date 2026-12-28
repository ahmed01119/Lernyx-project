import { Module } from '@nestjs/common';
import { WorkspaceStudents } from './application/workspace-students.js';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { CenterTeachersService } from './application/center-teachers.service.js';
import { CenterTeachersController } from './interface/center-teachers.controller.js';
import { AdminWorkspacesService } from './application/admin-workspaces.service.js';
import { BillingViewService } from './application/billing-view.service.js';
import { StaffService } from './application/staff.service.js';
import { StudentDevicesService, SupervisionService } from './application/supervision.service.js';
import { TeacherApplicationService } from './application/teacher-application.service.js';
import { WorkspaceAccessService } from './application/workspace-access.service.js';
import { AdminWorkspacesController } from './interface/admin-workspaces.controller.js';
import { MyWorkspacesController } from './interface/my-workspaces.controller.js';
import {
  CenterApplicationController,
  TeacherApplicationController,
} from './interface/teacher-application.controller.js';
import { WorkspaceController } from './interface/workspace.controller.js';
import { WorkspaceGuard } from './interface/workspace.guard.js';

// Workspaces module (section 7.1): teacher and center onboarding, staff, roles, invitations, supervision.
// The repository and the staff-roles lookup come from the global StaffRolesModule.
@Module({
  imports: [AdminModule, IdentityModule, BillingModule, TaxonomyModule],
  controllers: [
    TeacherApplicationController,
    CenterApplicationController,
    MyWorkspacesController,
    WorkspaceController,
    CenterTeachersController,
    AdminWorkspacesController,
  ],
  providers: [
    TeacherApplicationService,
    StaffService,
    SupervisionService,
    StudentDevicesService,
    WorkspaceAccessService,
    WorkspaceGuard,
    AdminWorkspacesService,
    BillingViewService,
    WorkspaceStudents,
    CenterTeachersService,
  ],
  // Later modules guard their own workspace routes with WorkspaceGuard.
  exports: [WorkspaceAccessService, WorkspaceGuard, WorkspaceStudents],
})
export class WorkspacesModule {}
