import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessService } from './application/access.service.js';
import { CodesService } from './application/codes.service.js';
import { PaymentsService } from './application/payments.service.js';
import { PricingService } from './application/pricing.service.js';
import { ReceiptsService } from './application/receipts.service.js';
import { RedeemService } from './application/redeem.service.js';
import { StudentPlaces } from './application/student-places.js';
import { TransferAccountsService } from './application/transfer-accounts.service.js';
import { ProductRepository } from './infrastructure/product.repository.js';
import { AccessController } from './interface/access.controller.js';
import {
  AccessCodesController,
  CodeBatchesController,
  RedeemController,
} from './interface/codes.controller.js';
import {
  CheckoutController,
  MyPaymentsController,
  ReceiptsController,
  TransferAccountsController,
} from './interface/payments.controller.js';
import { PricingController } from './interface/pricing.controller.js';

// Sales module (M2): prices and access terms, access given by hand (M2.1), prepaid codes (M2.2);
// payments by transfer (M2.3). Access lookups for other modules live in the global AccessLookupModule.
@Module({
  imports: [
    AdminModule,
    BillingModule,
    ContentModule,
    IdentityModule,
    WorkspacesModule,
    PublicPageModule,
  ],
  controllers: [
    PricingController,
    AccessController,
    CodeBatchesController,
    AccessCodesController,
    RedeemController,
    TransferAccountsController,
    ReceiptsController,
    CheckoutController,
    MyPaymentsController,
  ],
  providers: [
    PricingService,
    AccessService,
    CodesService,
    RedeemService,
    TransferAccountsService,
    PaymentsService,
    ReceiptsService,
    StudentPlaces,
    ProductRepository,
  ],
})
export class CommerceModule {}
