import { Module } from '@nestjs/common';
import { CenterAttendance } from './application/center-attendance.js';
import { AttendanceRepository } from './infrastructure/attendance.repository.js';

/**
 * A student's attendance for other modules (M5.6c): family, learning and my-data read it without
 * importing the centers module, which depends on modules that depend on them.
 */
@Module({
  providers: [CenterAttendance, AttendanceRepository],
  exports: [CenterAttendance],
})
export class CentersLookupModule {}
