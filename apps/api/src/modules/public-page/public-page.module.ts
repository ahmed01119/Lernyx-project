import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PHOTO_STORAGE } from './application/photo-storage.port.js';
import { ForgetPublicPage, PublicPageCache } from './application/public-page.cache.js';
import { PublicPageService } from './application/public-page.service.js';
import { PublicReadService } from './application/public-read.service.js';
import { LocalPhotoStorage } from './infrastructure/local-photo-storage.js';
import { PublicPageRepository } from './infrastructure/public-page.repository.js';
import { PublicReadRepository } from './infrastructure/public-read.repository.js';
import { PublicPageController } from './interface/public-page.controller.js';
import { PublicPhotosController } from './interface/public-photos.controller.js';
import { PublicReadController } from './interface/public-read.controller.js';

// Public page module (M1.4): the teacher's page settings and the public /t/:slug data.
@Module({
  imports: [AdminModule, WorkspacesModule],
  controllers: [PublicPageController, PublicPhotosController, PublicReadController],
  providers: [
    PublicPageService,
    PublicPageRepository,
    PublicReadService,
    PublicReadRepository,
    PublicPageCache,
    ForgetPublicPage,
    LocalPhotoStorage,
    // Local disk until a public bucket behind the CDN is set up.
    { provide: PHOTO_STORAGE, useExisting: LocalPhotoStorage },
  ],
  // Content changes drop the cached public answers.
  // Books keep their covers with the public pictures (M1.6).
  exports: [PublicPageCache, ForgetPublicPage, PHOTO_STORAGE, PublicReadService],
})
export class PublicPageModule {}
