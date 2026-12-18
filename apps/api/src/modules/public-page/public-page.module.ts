import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PHOTO_STORAGE } from './application/photo-storage.port.js';
import { PublicPageService } from './application/public-page.service.js';
import { LocalPhotoStorage } from './infrastructure/local-photo-storage.js';
import { PublicPageRepository } from './infrastructure/public-page.repository.js';
import { PublicPageController } from './interface/public-page.controller.js';
import { PublicPhotosController } from './interface/public-photos.controller.js';

// Public page module (M1.4): the teacher's page settings now; the public /t/:slug data next.
@Module({
  imports: [AdminModule, WorkspacesModule],
  controllers: [PublicPageController, PublicPhotosController],
  providers: [
    PublicPageService,
    PublicPageRepository,
    LocalPhotoStorage,
    // Local disk until a public bucket behind the CDN is set up.
    { provide: PHOTO_STORAGE, useExisting: LocalPhotoStorage },
  ],
})
export class PublicPageModule {}
