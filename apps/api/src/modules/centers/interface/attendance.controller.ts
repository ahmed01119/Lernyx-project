import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  type BranchDoor,
  type CardSheet,
  type CheckInResult,
  checkInSchema,
  type DoorResult,
  markAttendanceSchema,
  type MyCards,
  type RollRow,
  type SessionRoll,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema } from '../../content/interface/learn.controller.js';
import { WorkspaceRoute } from '../../workspaces/interface/workspace-route.decorator.js';
import { AttendanceService } from '../application/attendance.service.js';

/**
 * A session's attendance (M5.6a). Who may see and mark depends on whose group it is, so the service
 * checks: see `AttendanceService`.
 */
@Controller('workspace/group-sessions/:id/roll')
@WorkspaceRoute()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  async roll(@Param('id', { schema: idSchema }) id: string): Promise<{ data: SessionRoll }> {
    return { data: await this.attendance.roll(id) };
  }

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  async checkIn(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: checkInSchema }) body: z.output<typeof checkInSchema>,
  ): Promise<{ data: CheckInResult }> {
    return { data: await this.attendance.checkIn(id, body.code) };
  }

  @Put(':studentId')
  async mark(
    @Param('id', { schema: idSchema }) id: string,
    @Param('studentId', { schema: idSchema }) studentId: string,
    @Body({ schema: markAttendanceSchema }) body: z.output<typeof markAttendanceSchema>,
  ): Promise<{ data: RollRow }> {
    return { data: await this.attendance.mark(id, studentId, body.status) };
  }

  @Delete(':studentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(
    @Param('id', { schema: idSchema }) id: string,
    @Param('studentId', { schema: idSchema }) studentId: string,
  ): Promise<void> {
    await this.attendance.clear(id, studentId);
  }
}

/** Students' cards, printed at the desk (M5.6a). */
@Controller('workspace')
@WorkspaceRoute()
export class StudentCardsController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('groups/:id/cards')
  async groupCards(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CardSheet }> {
    return { data: await this.attendance.groupCards(id) };
  }

  @Get('center-students/:id/card')
  async card(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CardSheet }> {
    return { data: await this.attendance.studentCard(id) };
  }

  /** A new card for a lost one. */
  @Post('center-students/:id/card')
  @HttpCode(HttpStatus.OK)
  async renew(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CardSheet }> {
    return { data: await this.attendance.renewCard(id) };
  }
}

/** A branch's entrance (M5.6b): its sessions now, and numbers or cards as students come in. */
@Controller('workspace/branches/:id/door')
@WorkspaceRoute()
export class DoorController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  async door(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BranchDoor }> {
    return { data: await this.attendance.door(id) };
  }

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  async checkIn(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: checkInSchema }) body: z.output<typeof checkInSchema>,
  ): Promise<{ data: DoorResult }> {
    return { data: await this.attendance.doorCheckIn(id, body.code) };
  }
}

/** The student's own cards, one per center, for their phone. */
@Controller('learn/center-cards')
export class MyCardsController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  async mine(): Promise<{ data: MyCards }> {
    return { data: await this.attendance.myCards() };
  }
}
