import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PricingService } from './application/pricing.service.js';
import { ProductRepository } from './infrastructure/product.repository.js';
import { PricingController } from './interface/pricing.controller.js';

// Sales module (M2): prices and access terms (M2.1); access, codes and receipts follow.
@Module({
  imports: [AdminModule, WorkspacesModule, PublicPageModule],
  controllers: [PricingController],
  providers: [PricingService, ProductRepository],
})
export class CommerceModule {}
