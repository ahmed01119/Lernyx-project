import { HttpStatus, Injectable } from '@nestjs/common';
import { type NotificationPage, SELLING_NOTIFICATIONS } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService } from '../../../database/database.service.js';
import { NotificationRepository } from '../infrastructure/notification.repository.js';

/** The phone app shows nothing about paying (D124), so it does not count it either. */
const leftOut = () => (requestContext.get()?.app ? SELLING_NOTIFICATIONS : []);

/** The signed-in person's own notifications, from every workspace. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: NotificationRepository,
  ) {}

  async page(userId: string, limit: number, cursor?: string): Promise<NotificationPage> {
    return this.database.transaction(
      async (tx) => {
        const { rows, nextCursor } = await this.repo.page(tx, userId, limit, cursor, leftOut());
        return {
          data: rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            params: r.params,
            link: r.link,
            count: r.count,
            read: r.readAt !== null,
            at: r.lastAt.toISOString(),
          })),
          nextCursor,
          unread: await this.repo.unread(tx, userId, leftOut()),
        };
      },
      { userId },
    );
  }

  async unread(userId: string): Promise<number> {
    return this.database.transaction((tx) => this.repo.unread(tx, userId, leftOut()), { userId });
  }

  async open(userId: string, id: string): Promise<{ link: string | null }> {
    const opened = await this.database.transaction((tx) => this.repo.open(tx, userId, id), {
      userId,
    });
    if (!opened) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    return opened;
  }

  async markRead(userId: string, ids?: string[]): Promise<number> {
    return this.database.transaction(
      async (tx) => {
        await this.repo.markRead(tx, userId, ids, leftOut());
        return this.repo.unread(tx, userId, leftOut());
      },
      { userId },
    );
  }
}
