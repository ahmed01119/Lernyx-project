import { Module } from '@nestjs/common';
import { AuditLogWriter } from './infrastructure/audit-log.writer.js';

// Administration module (section 7.1): audit log now; settings, exports and imports later.
@Module({
  providers: [AuditLogWriter],
  exports: [AuditLogWriter],
})
export class AdminModule {}
