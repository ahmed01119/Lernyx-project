import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  type EnrollResult,
  enrollSchema,
  type GroupStudents,
  type GroupWaitlist,
  type MyGroup,
  type MyOffer,
  type StudentLookup,
  studentLookupSchema,
  type TransferTarget,
  transferSchema,
  withdrawSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { EnrollmentService } from '../application/enrollment.service.js';
import { TransfersService } from '../application/transfers.service.js';
import { WaitlistService } from '../application/waitlist.service.js';

const idSchema = z.uuid('INVALID');

/**
 * A center's students in groups (M5.5a). The desk registers (`centers.student.register`); a
 * group's students are seen by whoever sees the group.
 */
@Controller('workspace')
@WorkspaceRoute()
export class EnrollmentController {
  constructor(
    private readonly enrollment: EnrollmentService,
    private readonly waitlist: WaitlistService,
    private readonly transfers: TransfersService,
  ) {}

  @Get('center-students/lookup')
  @RequirePermission('centers.student.register')
  async lookup(
    @Query({ schema: studentLookupSchema }) query: z.output<typeof studentLookupSchema>,
  ): Promise<{ data: StudentLookup }> {
    return { data: await this.enrollment.lookup(query.phone) };
  }

  @Get('groups/:id/students')
  async students(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupStudents }> {
    return { data: await this.enrollment.students(id) };
  }

  @Post('groups/:id/students')
  @RequirePermission('centers.student.register')
  @RequireActivePlan()
  async enroll(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: enrollSchema }) body: z.output<typeof enrollSchema>,
  ): Promise<{ data: EnrollResult }> {
    return { data: await this.enrollment.enroll(id, body) };
  }

  // Waitlists (M5.5b).

  @Get('groups/:id/waitlist')
  async waiting(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupWaitlist }> {
    return { data: await this.waitlist.list(id) };
  }

  @Post('groups/:id/waitlist')
  @RequirePermission('centers.student.register')
  @RequireActivePlan()
  async addWaiting(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: enrollSchema }) body: z.output<typeof enrollSchema>,
  ): Promise<{ data: GroupWaitlist }> {
    return { data: await this.waitlist.add(id, body) };
  }

  @Post('waitlist/:id/enroll')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  @RequireActivePlan()
  async enrollWaiting(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: EnrollResult }> {
    return { data: await this.waitlist.enroll(id) };
  }

  @Post('waitlist/:id/remove')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  async removeWaiting(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: GroupWaitlist }> {
    return { data: await this.waitlist.remove(id) };
  }

  // Transfers and withdrawals (M5.5c).

  @Get('groups/:id/transfer-targets')
  @RequirePermission('centers.student.register')
  async transferTargets(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: TransferTarget[] }> {
    return { data: await this.transfers.targets(id) };
  }

  @Post('enrollments/:id/transfer')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  @RequireActivePlan()
  async transfer(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: transferSchema }) body: z.output<typeof transferSchema>,
  ): Promise<{ data: EnrollResult }> {
    return { data: await this.transfers.transfer(id, body.toGroupId) };
  }

  @Post('enrollments/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  async withdraw(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: withdrawSchema }) body: z.output<typeof withdrawSchema>,
  ): Promise<{ data: GroupStudents }> {
    return { data: await this.transfers.withdraw(id, body) };
  }
}

/** The signed-in student's groups and offered places, across centers (M5.5a, M5.5b). */
@Controller('learn')
export class MyGroupsController {
  constructor(
    private readonly enrollment: EnrollmentService,
    private readonly waitlist: WaitlistService,
  ) {}

  @Get('groups')
  @Header('Cache-Control', 'no-store')
  async mine(): Promise<{ data: MyGroup[] }> {
    return { data: await this.enrollment.mine() };
  }

  @Get('group-offers')
  @Header('Cache-Control', 'no-store')
  async offers(): Promise<{ data: MyOffer[] }> {
    return { data: await this.waitlist.myOffers() };
  }

  @Post('group-offers/:id/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  async accept(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.waitlist.decide(id, true);
  }

  @Post('group-offers/:id/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  async decline(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.waitlist.decide(id, false);
  }
}
