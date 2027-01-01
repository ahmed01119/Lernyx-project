import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { AssistantLeave } from './application/assistant-leave.js';
import { FamilyLookup } from './application/family-lookup.js';
import { AssistantConsentRepository } from './infrastructure/assistant-consent.repository.js';
import { FamilyRepository } from './infrastructure/family.repository.js';

/** Apart from the family module, which depends (through reports) on modules that ask this. */
@Module({
  imports: [IdentityModule, TaxonomyModule],
  providers: [FamilyLookup, FamilyRepository, AssistantLeave, AssistantConsentRepository],
  exports: [FamilyLookup, AssistantLeave],
})
export class FamilyLookupModule {}
