import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BranchesService } from './application/branches.service.js';
import { GroupClassesService } from './application/group-classes.service.js';
import { GroupClassRepository } from './infrastructure/group-class.repository.js';
import {
  GroupClassesController,
  StudentGroupClassesController,
} from './interface/group-classes.controller.js';
import { LiveModule } from '../live/live.module.js';
import { GroupsService } from './application/groups.service.js';
import { GroupRepository } from './infrastructure/group.repository.js';
import { BranchesController } from './interface/branches.controller.js';
import { GroupsController } from './interface/groups.controller.js';
import { EnrollmentService } from './application/enrollment.service.js';
import { EnrollmentRepository } from './infrastructure/enrollment.repository.js';
import { WaitlistEngine } from './application/waitlist-engine.js';
import { TransfersService } from './application/transfers.service.js';
import { BookingsService } from './application/bookings.service.js';
import { BookingSweeper } from './application/booking-sweeper.js';
import { BookingRepository } from './infrastructure/booking.repository.js';
import {
  DeskBookingsController,
  MyBookingsController,
  PublicPlacesController,
} from './interface/bookings.controller.js';
import { WaitlistService } from './application/waitlist.service.js';
import { WaitlistRepository } from './infrastructure/waitlist.repository.js';
import { EnrollmentController, MyGroupsController } from './interface/enrollment.controller.js';
import {
  AttendanceController,
  DoorController,
  MyCardsController,
  StudentCardsController,
} from './interface/attendance.controller.js';
import { AttendanceService } from './application/attendance.service.js';
import { FamilyLookupModule } from '../family/family-lookup.module.js';
import { AttendanceCloser } from './application/attendance-closer.js';
import { SessionChangesService } from './application/session-changes.service.js';
import { CenterPaymentsService } from './application/center-payments.service.js';
import { CenterPaymentRepository } from './infrastructure/center-payment.repository.js';
import { CenterPaymentsController } from './interface/center-payments.controller.js';
import { SessionChangeRepository } from './infrastructure/session-change.repository.js';
import { SessionChangesController } from './interface/session-changes.controller.js';
import { AttendanceRepository } from './infrastructure/attendance.repository.js';

// Centers module (section 7.1, M5): branches and rooms (M5.1), groups and timetables (M5.3),
// students in groups and booking from the center's page (M5.5), attendance and cards (M5.6); desk
// payments follow. The branch repository comes from the global BranchLookupModule.
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    BillingModule,
    IdentityModule,
    TaxonomyModule,
    PublicPageModule,
    // Its meeting rooms carry online sessions (M7.4).
    LiveModule,
    // Absent students' parents are told (M5.6c).
    FamilyLookupModule,
  ],
  controllers: [
    SessionChangesController,
    CenterPaymentsController,
    BranchesController,
    GroupsController,
    EnrollmentController,
    MyGroupsController,
    PublicPlacesController,
    MyBookingsController,
    DeskBookingsController,
    GroupClassesController,
    StudentGroupClassesController,
    AttendanceController,
    DoorController,
    StudentCardsController,
    MyCardsController,
  ],
  providers: [
    GroupClassesService,
    GroupClassRepository,
    BranchesService,
    GroupsService,
    GroupRepository,
    EnrollmentService,
    EnrollmentRepository,
    WaitlistService,
    TransfersService,
    BookingsService,
    BookingSweeper,
    BookingRepository,
    WaitlistEngine,
    WaitlistRepository,
    AttendanceService,
    AttendanceCloser,
    SessionChangesService,
    CenterPaymentsService,
    CenterPaymentRepository,
    SessionChangeRepository,
    AttendanceRepository,
  ],
  // The student's "coming up" card shows online sessions (M7.4).
  exports: [GroupClassRepository],
})
export class CentersModule {}
