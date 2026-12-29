import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { FamilyLookup } from './application/family-lookup.js';
import { FamilyRepository } from './infrastructure/family.repository.js';

/** Apart from the family module, which depends (through reports) on modules that ask this. */
@Module({
  imports: [IdentityModule],
  providers: [FamilyLookup, FamilyRepository],
  exports: [FamilyLookup],
})
export class FamilyLookupModule {}
