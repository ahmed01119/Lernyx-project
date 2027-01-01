import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { MyDataService } from './application/my-data.service.js';
import { MyDataRepository } from './infrastructure/my-data.repository.js';
import { MyDataController } from './interface/my-data.controller.js';

/** Downloading everything Lernova keeps about oneself (M12.5). */
@Module({
  imports: [AdminModule, IdentityModule],
  controllers: [MyDataController],
  providers: [MyDataService, MyDataRepository],
})
export class MyDataModule {}
