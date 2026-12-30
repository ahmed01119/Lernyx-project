import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { MarkSignals } from './application/mark-signals.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AssignmentsService } from './application/assignments.service.js';
import { AttemptsService } from './application/attempts.service.js';
import { ExtraAttemptsService } from './application/extra-attempts.service.js';
import { ExtraAttemptRepository } from './infrastructure/extra-attempt.repository.js';
import { ExtraAttemptsController } from './interface/extra-attempts.controller.js';
import { HandInsService } from './application/hand-ins.service.js';
import { BankService } from './application/bank.service.js';
import { BankRepository } from './infrastructure/bank.repository.js';
import { QuestionDraftsService } from './application/question-drafts.service.js';
import { QUESTION_WRITER } from './application/question-writer.port.js';
import { QuestionDraftRepository } from './infrastructure/question-draft.repository.js';
import { questionWriterFromEnv } from './infrastructure/question.writers.js';
import { QuestionDraftsController } from './interface/question-drafts.controller.js';
import { ENV } from '../../config/config.module.js';
import { AiModule } from '../ai/ai.module.js';
import { BankController } from './interface/bank.controller.js';
import { ExamsService } from './application/exams.service.js';
import { GradingService } from './application/grading.service.js';
import { ResultsService } from './application/results.service.js';
import { StudentWork } from './application/student-work.js';
import { StudentMarks } from './application/student-marks.js';
import { ResultsRepository } from './infrastructure/results.repository.js';
import { MyResultsController, ResultsController } from './interface/results.controller.js';
import { GradingRepository } from './infrastructure/grading.repository.js';
import { GradingController } from './interface/grading.controller.js';
import { AttemptRepository } from './infrastructure/attempt.repository.js';
import { AttemptsController } from './interface/attempts.controller.js';
import { ExamsController } from './interface/exams.controller.js';
import {
  AssignmentsController,
  HandInsController,
  StudentAssignmentsController,
} from './interface/assignments.controller.js';

// Assessment module (section 7.1, M3): exams, attempts, marking, results and assignments (M3.5).
// Its repository and the outline adapter come from the global ExamItemsModule.
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    ContentModule,
    PublicPageModule,
    IdentityModule,
    TaxonomyModule,
    AiModule,
  ],
  controllers: [
    ExtraAttemptsController,
    ExamsController,
    BankController,
    QuestionDraftsController,
    AttemptsController,
    GradingController,
    ResultsController,
    MyResultsController,
    AssignmentsController,
    HandInsController,
    StudentAssignmentsController,
  ],
  providers: [
    ExtraAttemptRepository,
    ExtraAttemptsService,
    MarkSignals,
    StudentWork,
    ExamsService,
    BankService,
    BankRepository,
    QuestionDraftsService,
    QuestionDraftRepository,
    { provide: QUESTION_WRITER, inject: [ENV], useFactory: questionWriterFromEnv },
    AttemptsService,
    AttemptRepository,
    GradingService,
    GradingRepository,
    ResultsService,
    StudentMarks,
    ResultsRepository,
    AssignmentsService,
    HandInsService,
  ],
  // Help requests (M4.3) read a finished attempt as its student sees it.
  // Parents (M6.1) read their child's marks.
  exports: [AttemptsService, MarkSignals, StudentMarks, StudentWork],
})
export class AssessmentModule {}
