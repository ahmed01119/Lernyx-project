import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TaxonomyService } from './application/taxonomy.service.js';
import { TaxonomyRepository } from './infrastructure/taxonomy.repository.js';
import {
  AdminTaxonomyController,
  StudentProfileController,
  TaxonomyController,
} from './interface/taxonomy.controller.js';

// Academic taxonomy (section 7.1): systems, stages, grades, subjects, academic years.
// The student's grade is stored by identity; this module checks it against the taxonomy.
@Module({
  imports: [AdminModule, IdentityModule],
  controllers: [TaxonomyController, StudentProfileController, AdminTaxonomyController],
  providers: [TaxonomyService, TaxonomyRepository],
  // Content checks a course's grade and subject against the taxonomy.
  exports: [TaxonomyRepository],
})
export class TaxonomyModule {}
