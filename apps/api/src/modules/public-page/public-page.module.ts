import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AdminPlatformsService } from './application/admin-platforms.service.js';
import { OwnPlatformService } from './application/own-platform.service.js';
import { OwnPlatformRepository } from './infrastructure/own-platform.repository.js';
import {
  AdminPlatformsController,
  OwnPlatformController,
} from './interface/own-platform.controller.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PHOTO_STORAGE } from './application/photo-storage.port.js';
import { PublicPageService } from './application/public-page.service.js';
import { PublicReadService } from './application/public-read.service.js';
import { LocalPhotoStorage } from './infrastructure/local-photo-storage.js';
import { PublicPageRepository } from './infrastructure/public-page.repository.js';
import { PublicReadRepository } from './infrastructure/public-read.repository.js';
import { PublicPageController } from './interface/public-page.controller.js';
import { PublicPhotosController } from './interface/public-photos.controller.js';
import {
  PublicCentersController,
  PublicReadController,
} from './interface/public-read.controller.js';
import { PublicCenterRepository } from './infrastructure/public-center.repository.js';
import { PlatformHostsService } from './application/platform-hosts.service.js';
import { PlatformHostController, PlatformHostMiddleware } from './interface/platform-host.js';
import { DirectoryCache } from './application/directory.cache.js';
import { DirectoryService } from './application/directory.service.js';
import { ExploreController } from './interface/explore.controller.js';
import { DirectoryController } from './interface/directory.controller.js';

// Public page module (M1.4): the teacher's page settings and the public /t/:slug data, and the
// teacher's own platform under their name (M2.5).
@Module({
  imports: [AdminModule, BillingModule, IdentityModule, WorkspacesModule],
  controllers: [
    PublicPageController,
    PublicPhotosController,
    PublicReadController,
    PublicCentersController,
    OwnPlatformController,
    AdminPlatformsController,
    PlatformHostController,
    DirectoryController,
    ExploreController,
  ],
  providers: [
    PublicPageService,
    PublicPageRepository,
    PublicReadService,
    PublicReadRepository,
    PublicCenterRepository,
    OwnPlatformService,
    AdminPlatformsService,
    OwnPlatformRepository,
    PlatformHostsService,
    DirectoryService,
    DirectoryCache,
    LocalPhotoStorage,
    // Local disk until a public bucket behind the CDN is set up.
    { provide: PHOTO_STORAGE, useExisting: LocalPhotoStorage },
  ],
  // The cache itself is in the global PublicCacheModule.
  // Books keep their covers with the public pictures (M1.6).
  exports: [PHOTO_STORAGE, PublicReadService],
})
export class PublicPageModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(PlatformHostMiddleware).forRoutes('*path');
  }
}
