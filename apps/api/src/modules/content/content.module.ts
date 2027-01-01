import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AiModule } from '../ai/ai.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BookPagesService } from './application/book-pages.service.js';
import { BookReaderService } from './application/book-reader.service.js';
import { BooksService } from './application/books.service.js';
import { CoursesService } from './application/courses.service.js';
import { LibraryService } from './application/library.service.js';
import { LearningService } from './application/learning.service.js';
import { TeachingInsightsService } from './application/teaching-insights.service.js';
import { MEDIA_STORAGE } from './application/media-storage.port.js';
import { MediaService } from './application/media.service.js';
import { CourseOrder } from './application/course-order.service.js';
import { HandInStorage } from './application/hand-in-storage.service.js';
import { OutlineItems } from './application/outline-items.service.js';
import { StudySignals } from './application/study-signals.js';
import { BookRepository } from './infrastructure/book.repository.js';
import { ContentRepository } from './infrastructure/content.repository.js';
import { LearningRepository } from './infrastructure/learning.repository.js';
import { LocalMediaStorage } from './infrastructure/local-media-storage.js';
import { BookReaderController } from './interface/book-reader.controller.js';
import { BooksController } from './interface/books.controller.js';
import { PublicBookSampleController } from './interface/public-book-sample.controller.js';
import { CoursesController } from './interface/courses.controller.js';
import { LearnController, MyLearningController } from './interface/learn.controller.js';
import { TeachingInsightsController } from './interface/teaching-insights.controller.js';
import { LocalMediaController } from './interface/local-media.controller.js';
import { MediaController } from './interface/media.controller.js';

// Content module (section 7.1, M1): courses, units, lessons and their media; publishing and
// watching follow in later M1 steps. MediaRepository comes from the global MediaUsageModule.
@Module({
  imports: [
    AdminModule,
    IdentityModule,
    TaxonomyModule,
    WorkspacesModule,
    BillingModule,
    PublicPageModule,
    AiModule,
  ],
  controllers: [
    CoursesController,
    MediaController,
    LocalMediaController,
    LearnController,
    BookReaderController,
    MyLearningController,
    TeachingInsightsController,
    BooksController,
    PublicBookSampleController,
  ],
  providers: [
    CourseOrder,
    StudySignals,
    CoursesService,
    OutlineItems,
    HandInStorage,
    ContentRepository,
    MediaService,
    LearningService,
    LibraryService,
    BooksService,
    BookPagesService,
    BookReaderService,
    BookRepository,
    TeachingInsightsService,
    LearningRepository,
    LocalMediaStorage,
    // Videos play from Bunny Stream once the worker has sent them (M12.3c).
    { provide: MEDIA_STORAGE, useExisting: LocalMediaStorage },
  ],
  // Receipts are kept in the same private storage (M2.3), outside the teacher's plan storage.
  // Exams and assignments (assessment module, M3) are outline items: their title, place and release
  // live here. Files handed in for assignments are files of the workspace (M3.5a).
  // A live class's recording becomes a lesson of the course (M7.3).
  exports: [
    MEDIA_STORAGE,
    OutlineItems,
    HandInStorage,
    StudySignals,
    MediaService,
    ContentRepository,
    LearningService,
  ],
})
export class ContentModule {}
