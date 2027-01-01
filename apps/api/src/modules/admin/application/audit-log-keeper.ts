import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';

/**
 * Run by the worker every day (M11.6, D125, SEC2): drops the months of the activity log that are
 * over 3 years old. The database decides which; the app itself can delete nothing from the log.
 */
@Injectable()
export class AuditLogKeeper {
  constructor(private readonly database: DatabaseService) {}

  /** Returns how many months were dropped. */
  async run(): Promise<number> {
    return this.database.transaction(async (tx) => {
      const { rows } = await tx.execute<{ dropped: number }>(
        sql`select drop_old_audit_logs() as dropped`,
      );
      return rows[0].dropped;
    });
  }
}
