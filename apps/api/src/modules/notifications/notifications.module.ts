import { Global, Module } from '@nestjs/common';
import { Notifier } from './application/notifier.js';
import { NotificationsService } from './application/notifications.service.js';
import { NotificationRepository } from './infrastructure/notification.repository.js';
import { PushService } from './application/push.service.js';
import { PushRepository } from './infrastructure/push.repository.js';
import { NotificationsController } from './interface/notifications.controller.js';
import { PushController } from './interface/push.controller.js';

/**
 * In-app notifications (M4.2, D91). Global so every module can tell people about its changes
 * through `Notifier` without importing this one. Team lookups come from the workspaces module
 * (TEAM_DIRECTORY, provided by StaffRolesModule).
 */
@Global()
@Module({
  controllers: [NotificationsController, PushController],
  providers: [NotificationRepository, PushRepository, Notifier, NotificationsService, PushService],
  exports: [Notifier, PushRepository],
})
export class NotificationsModule {}
