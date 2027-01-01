import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { notificationsQuerySchema, type NotificationPage } from '@edu/shared';
import { z } from 'zod';
import { requestContext } from '../../../common/request-context/request-context.js';
import { NotificationsService } from '../application/notifications.service.js';

const readSchema = z.object({ ids: z.array(z.uuid('INVALID')).min(1).max(100).optional() });

function me(): string {
  const userId = requestContext.get()?.userId;
  if (!userId) throw new Error('No signed-in user');
  return userId;
}

/** The bell (M4.2): the signed-in person's notifications. */
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async page(
    @Query({ schema: notificationsQuerySchema }) query: z.output<typeof notificationsQuerySchema>,
  ): Promise<NotificationPage> {
    return this.notifications.page(me(), query.limit, query.cursor);
  }

  /** Asked often (each page and every minute): a count only. */
  @Get('unread')
  async unread(): Promise<{ data: { unread: number } }> {
    return { data: { unread: await this.notifications.unread(me()) } };
  }

  /** One opened from the phone's own list (M11.3), which holds only its id: where it goes. */
  @Post(':id/open')
  @HttpCode(HttpStatus.OK)
  async open(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
  ): Promise<{ data: { link: string | null } }> {
    return { data: await this.notifications.open(me(), id) };
  }

  /** Marks the given ones as read, or all of them without `ids`. Answers the unread count left. */
  @Post('read')
  @HttpCode(HttpStatus.OK)
  async read(
    @Body({ schema: readSchema }) body: z.output<typeof readSchema>,
  ): Promise<{ data: { unread: number } }> {
    return { data: { unread: await this.notifications.markRead(me(), body.ids) } };
  }
}
