import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MyReviewService } from './application/my-review.service.js';
import { ReviewsService } from './application/reviews.service.js';
import {
  AdminReviewsController,
  MyReviewController,
  TeamReviewsController,
} from './interface/reviews.controller.js';

// Reviews module (section 7.1, M2.4c): course ratings by students, the teacher's answers and
// reports, and the Super Admin's decisions. Its reads for others are in ReviewLookupModule.
@Module({
  imports: [AdminModule, IdentityModule, WorkspacesModule, PublicPageModule],
  controllers: [MyReviewController, TeamReviewsController, AdminReviewsController],
  providers: [MyReviewService, ReviewsService],
})
export class ReviewsModule {}
