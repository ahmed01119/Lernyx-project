import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { StaffRolesModule } from './modules/workspaces/staff-roles.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { TaxonomyModule } from './modules/taxonomy/taxonomy.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { PublicPageModule } from './modules/public-page/public-page.module.js';
import { PublicCacheModule } from './modules/public-page/public-cache.module.js';
import { MediaUsageModule } from './modules/content/media-usage.module.js';
import { CourseTeachingModule } from './modules/content/course-teaching.module.js';
import { FarStorageModule } from './common/storage/far-storage.module.js';
import { MailModule } from './common/mail/mail.module.js';
import { AccessLookupModule } from './modules/commerce/access-lookup.module.js';
import { ReviewLookupModule } from './modules/reviews/review-lookup.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { CommerceModule } from './modules/commerce/commerce.module.js';
import { ExamItemsModule } from './modules/assessment/exam-items.module.js';
import { AssessmentModule } from './modules/assessment/assessment.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { LearningModule } from './modules/learning/learning.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { BranchLookupModule } from './modules/centers/branch-lookup.module.js';
import { LiveModule } from './modules/live/live.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { FamilyModule } from './modules/family/family.module.js';
import { MyDataModule } from './modules/my-data/my-data.module.js';
import { CentersModule } from './modules/centers/centers.module.js';

// Root module. Business modules (identity, workspaces, content, …) are added here as milestones land.
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    MailModule,
    FarStorageModule,
    AdminModule,
    StaffRolesModule,
    NotificationsModule,
    IdentityModule,
    BillingModule,
    WorkspacesModule,
    PlatformModule,
    TaxonomyModule,
    MediaUsageModule,
    CourseTeachingModule,
    AccessLookupModule,
    ReviewLookupModule,
    BranchLookupModule,
    ExamItemsModule,
    ContentModule,
    PublicCacheModule,
    PublicPageModule,
    CommerceModule,
    ReviewsModule,
    AssessmentModule,
    LiveModule,
    SupportModule,
    LearningModule,
    ReportsModule,
    CentersModule,
    FamilyModule,
    AssistantModule,
    MyDataModule,
    HealthModule,
  ],
})
export class AppModule {}
