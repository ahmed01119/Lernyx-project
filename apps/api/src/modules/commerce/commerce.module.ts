import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessService } from './application/access.service.js';
import { BundlesService } from './application/bundles.service.js';
import { CodesService } from './application/codes.service.js';
import { CouponCheck } from './application/coupon-check.js';
import { CouponsService } from './application/coupons.service.js';
import { GiftEngine } from './application/gift-engine.js';
import { GiftsService } from './application/gifts.service.js';
import { InstallmentEngine } from './application/installment-engine.js';
import { InstallmentsService } from './application/installments.service.js';
import { PaymentsService } from './application/payments.service.js';
import { PricingService } from './application/pricing.service.js';
import { ReceiptsService } from './application/receipts.service.js';
import { RedeemService } from './application/redeem.service.js';
import { WrongCodes } from './infrastructure/wrong-codes.js';
import { ReferralEngine } from './application/referral-engine.js';
import { ReferralsService } from './application/referrals.service.js';
import { StudentPlaces } from './application/student-places.js';
import { TransferAccountsService } from './application/transfer-accounts.service.js';
import { CouponRepository } from './infrastructure/coupon.repository.js';
import { GiftRepository } from './infrastructure/gift.repository.js';
import { ProductRepository } from './infrastructure/product.repository.js';
import { ReferralRepository } from './infrastructure/referral.repository.js';
import { AccessController } from './interface/access.controller.js';
import {
  AccessCodesController,
  CodeBatchesController,
  RedeemController,
} from './interface/codes.controller.js';
import { BundlesController } from './interface/bundles.controller.js';
import { CouponsController } from './interface/coupons.controller.js';
import {
  CheckoutController,
  MyPaymentsController,
  ReceiptsController,
  TransferAccountsController,
} from './interface/payments.controller.js';
import { GiftsController } from './interface/gifts.controller.js';
import {
  InstallmentsController,
  MyInstallmentsController,
} from './interface/installments.controller.js';
import { PricingController } from './interface/pricing.controller.js';
import { InvitesController, ReferralsController } from './interface/referrals.controller.js';

// Sales module (M2): prices and access terms, access given by hand (M2.1), prepaid codes (M2.2);
// payments by transfer (M2.3), discount coupons (M8.1), bundles (M8.2), prices paid in parts (M8.3),
// gifts (M8.4), referrals (M8.5). Access lookups for other modules live in the global
// AccessLookupModule.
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
    CouponsController,
    BundlesController,
    InstallmentsController,
    MyInstallmentsController,
    GiftsController,
    ReferralsController,
    InvitesController,
  ],
  providers: [
    PricingService,
    AccessService,
    CodesService,
    RedeemService,
    WrongCodes,
    TransferAccountsService,
    PaymentsService,
    ReceiptsService,
    CouponsService,
    BundlesService,
    InstallmentEngine,
    InstallmentsService,
    GiftEngine,
    GiftsService,
    GiftRepository,
    ReferralEngine,
    ReferralsService,
    ReferralRepository,
    CouponCheck,
    CouponRepository,
    StudentPlaces,
    ProductRepository,
  ],
})
export class CommerceModule {}
