import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  type BookingDecision,
  bookingSchema,
  type CenterPlaces,
  confirmBookingSchema,
  declineBookingSchema,
  type DeskBookings,
  type MyBookings,
} from '@edu/shared';
import { z } from 'zod';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { RateLimiter } from '../../../redis/rate-limiter.js';
import { PUBLIC_READS } from '../../public-page/interface/public-read.controller.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { BookingsService } from '../application/bookings.service.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z.string().trim().toLowerCase().min(1).max(63);

/** How full a center's listed groups are, for its page (M5.5d): badges, not numbers. */
@Controller('public/centers')
@Public()
export class PublicPlacesController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':slug/places')
  async places(
    @Param('slug', { schema: slugSchema }) slug: string,
  ): Promise<{ data: CenterPlaces }> {
    await this.limiter.hit(PUBLIC_READS, requestContext.get()?.ip ?? 'unknown');
    return { data: await this.bookings.places(slug) };
  }
}

/** The signed-in student's booking requests, across centers (M5.5d). */
@Controller('learn/bookings')
export class MyBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  async mine(): Promise<{ data: MyBookings }> {
    return { data: await this.bookings.mine() };
  }

  @Post()
  async request(
    @Body({ schema: bookingSchema }) body: z.output<typeof bookingSchema>,
  ): Promise<{ data: MyBookings }> {
    return { data: await this.bookings.request(body) };
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(@Param('id', { schema: idSchema }) id: string): Promise<{ data: MyBookings }> {
    return { data: await this.bookings.cancel(id) };
  }
}

/** Requests waiting for the desk (`centers.student.register`, M5.5d). */
@Controller('workspace/bookings')
@WorkspaceRoute()
export class DeskBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  @RequirePermission('centers.student.register')
  async list(): Promise<{ data: DeskBookings }> {
    return { data: await this.bookings.list() };
  }

  @Get('waiting')
  @RequirePermission('centers.student.register')
  async waiting(): Promise<{ data: { count: number } }> {
    return { data: await this.bookings.waiting() };
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  @RequireActivePlan()
  async confirm(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: confirmBookingSchema }) body: z.output<typeof confirmBookingSchema>,
  ): Promise<{ data: BookingDecision }> {
    return { data: await this.bookings.confirm(id, body.as) };
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.student.register')
  async decline(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: declineBookingSchema }) body: z.output<typeof declineBookingSchema>,
  ): Promise<{ data: DeskBookings }> {
    return { data: await this.bookings.decline(id, body.reason) };
  }
}
