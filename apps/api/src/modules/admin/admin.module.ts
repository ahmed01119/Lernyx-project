import { Module } from '@nestjs/common';
import { AuditLogReader } from './infrastructure/audit-log.reader.js';
import { AuditLogWriter } from './infrastructure/audit-log.writer.js';

// Administration module (section 7.1): audit log now; settings, exports and imports later.
@Module({
  providers: [AuditLogWriter, AuditLogReader],
  exports: [AuditLogWriter, AuditLogReader],
})
export class AdminModule {}
