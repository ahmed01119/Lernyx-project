import { Global, Module } from '@nestjs/common';
import { Notifier } from './application/notifier.js';
import { NotificationsService } from './application/notifications.service.js';
import { NotificationRepository } from './infrastructure/notification.repository.js';
import { NotificationsController } from './interface/notifications.controller.js';

/**
 * In-app notifications (M4.2, D91). Global so every module can tell people about its changes
 * through `Notifier` without importing this one. Team lookups come from the workspaces module
 * (TEAM_DIRECTORY, provided by StaffRolesModule).
 */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationRepository, Notifier, NotificationsService],
  exports: [Notifier],
})
export class NotificationsModule {}
