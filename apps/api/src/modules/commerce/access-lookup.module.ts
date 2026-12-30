import { Global, Module } from '@nestjs/common';
import { STUDENT_USAGE } from '../workspaces/application/student-usage.port.js';
import { AccessLookup } from './application/access-lookup.js';
import { CommerceFigures } from './application/commerce-figures.js';
import { AccessRepository } from './infrastructure/access.repository.js';
import { BundleRepository } from './infrastructure/bundle.repository.js';
import { CodeRepository } from './infrastructure/code.repository.js';
import { InstallmentRepository } from './infrastructure/installment.repository.js';
import { PaymentRepository } from './infrastructure/payment.repository.js';

/**
 * Global so content (lessons, course and book states) and workspaces (plan usage) can ask about
 * access without importing the commerce module, which depends on them.
 */
@Global()
@Module({
  providers: [
    AccessRepository,
    BundleRepository,
    CodeRepository,
    InstallmentRepository,
    PaymentRepository,
    AccessLookup,
    CommerceFigures,
    { provide: STUDENT_USAGE, useExisting: AccessLookup },
  ],
  exports: [
    AccessRepository,
    BundleRepository,
    CodeRepository,
    InstallmentRepository,
    PaymentRepository,
    AccessLookup,
    CommerceFigures,
    STUDENT_USAGE,
  ],
})
export class AccessLookupModule {}
