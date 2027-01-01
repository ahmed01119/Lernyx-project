import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { FileScanRepository, type NewScan } from '../infrastructure/file-scan.repository.js';

/**
 * The door in front of every file but videos (M12.3b, D126): until the worker has scanned it, only
 * whoever sent it may open it, and never once something was found in it. Without a scanner
 * (CLAMAV_HOST) files are still noted, so that they are scanned when there is one.
 */
@Injectable()
export class FileScans {
  private readonly on: boolean;

  constructor(
    @Inject(ENV) env: Env,
    private readonly database: DatabaseService,
    private readonly repo: FileScanRepository,
  ) {
    this.on = env.CLAMAV_HOST !== undefined;
  }

  /** In the transaction that records the file. */
  add(tx: Tx, scan: NewScan): Promise<void> {
    return this.repo.add(tx, scan);
  }

  /** Refuses a file this person may not open yet, or nobody may any more. Not inside a transaction. */
  async admit(ref: string, userId: string | undefined): Promise<void> {
    const scan = await this.database.transaction(
      async (tx) => {
        const known = await this.repo.find(tx, ref);
        if (known || !this.on) return known;
        // From before there was a scanner, or a file nobody noted: it is scanned now.
        await this.repo.add(tx, { ref, workspaceId: ref.split('/')[0] });
        return this.repo.find(tx, ref);
      },
      { platformAdmin: true },
    );
    if (scan?.state === 'INFECTED') throw new AppError('FILE_INFECTED', HttpStatus.GONE);
    if (!this.on || scan?.state === 'CLEAN') return;
    if (scan?.senderUserId && scan.senderUserId === userId) return;
    throw new AppError('FILE_BEING_SCANNED', HttpStatus.CONFLICT);
  }
}
