import { Body, Controller, Get, Header, Param, Post, Query } from '@nestjs/common';
import {
  type EnrollResult,
  enrollSchema,
  type GroupStudents,
  type MyGroup,
  type StudentLookup,
  studentLookupSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { EnrollmentService } from '../application/enrollment.service.js';

const idSchema = z.uuid('INVALID');

/**
 * A center's students in groups (M5.5a). The desk registers (`centers.student.register`); a
 * group's students are seen by whoever sees the group.
 */
@Controller('workspace')
@WorkspaceRoute()
export class EnrollmentController {
  constructor(private readonly enrollment: EnrollmentService) {}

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
}

/** The signed-in student's groups, across centers (M5.5a). */
@Controller('learn/groups')
export class MyGroupsController {
  constructor(private readonly enrollment: EnrollmentService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async mine(): Promise<{ data: MyGroup[] }> {
    return { data: await this.enrollment.mine() };
  }
}
