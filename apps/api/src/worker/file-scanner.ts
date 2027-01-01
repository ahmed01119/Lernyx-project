import { Inject, Injectable, Logger } from '@nestjs/common';
import { ScanFailed, scanWithClamAv } from '../common/scan/clamav.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DatabaseService } from '../database/database.service.js';
import {
  MEDIA_STORAGE,
  type MediaStorage,
} from '../modules/content/application/media-storage.port.js';
import { FileScanRepository } from '../modules/content/infrastructure/file-scan.repository.js';
import type { FileScanRow } from '../modules/content/infrastructure/media.schema.js';
import { Notifier } from '../modules/notifications/application/notifier.js';

const PIECE_BYTES = 1024 * 1024;
const BATCH = 50;
/** A run ends after this long; the next starts within seconds. */
const RUN_MS = 5 * 60_000;
const ADMIN = { platformAdmin: true };

/**
 * Scans files for malware (M12.3b, D126): a clean one opens for everybody it is for; one with
 * something in it is deleted and its sender told. While the scanner is down files wait.
 */
@Injectable()
export class FileScanner {
  private readonly logger = new Logger(FileScanner.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly database: DatabaseService,
    private readonly repo: FileScanRepository,
    private readonly notifier: Notifier,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  /** Returns how many files were decided. */
  async run(): Promise<number> {
    const host = this.env.CLAMAV_HOST;
    if (!host) return 0;
    const started = Date.now();
    const seen = new Set<string>();
    let decided = 0;
    for (;;) {
      const waiting = await this.database.transaction((tx) => this.repo.waiting(tx, BATCH), ADMIN);
      const next = waiting.filter((scan) => !seen.has(scan.ref));
      if (next.length === 0) return decided;
      for (const scan of next) {
        if (Date.now() - started > RUN_MS) return decided;
        seen.add(scan.ref);
        if (await this.scan(scan, { host, port: this.env.CLAMAV_PORT })) decided++;
      }
    }
  }

  private async scan(scan: FileScanRow, server: { host: string; port: number }): Promise<boolean> {
    const size = await this.storage.storedBytes(scan.ref);
    if (size === 0) {
      // Deleted since. Were it only late, opening it would note it again.
      await this.database.transaction((tx) => this.repo.forget(tx, scan.ref), ADMIN);
      return false;
    }
    let result;
    try {
      result = await scanWithClamAv(server, this.pieces(scan.ref, size));
    } catch (error) {
      await this.database.transaction((tx) => this.repo.tried(tx, scan.ref), ADMIN);
      // The scanner is down: no use sending it the others.
      if (!(error instanceof ScanFailed)) throw error;
      this.logger.error(`Could not scan ${scan.ref}: ${error.message}`);
      return false;
    }
    if (result.clean) {
      await this.database.transaction(
        (tx) => this.repo.decide(tx, scan.ref, { state: 'CLEAN' }),
        ADMIN,
      );
      return true;
    }
    const { found } = result;
    this.logger.warn(`Malware in ${scan.ref}: ${found}`);
    const cut = await this.database.transaction(async (tx) => {
      if (!(await this.repo.decide(tx, scan.ref, { state: 'INFECTED', found }))) return [];
      const refs = await this.repo.fail(tx, scan.ref);
      if (scan.senderUserId) {
        await this.notifier.notify(tx, [scan.senderUserId], scan.workspaceId, {
          kind: 'FILE_INFECTED',
          params: { file: scan.fileName },
          dedupeKey: `infected:${scan.ref}`,
        });
      }
      return refs;
    }, ADMIN);
    // Nobody can open it any more, whether or not deleting works.
    for (const ref of [scan.ref, ...cut]) {
      await this.storage.remove(ref).catch((error: unknown) => {
        this.logger.error(`Could not delete the infected file ${ref}: ${String(error)}`);
      });
    }
    return true;
  }

  private async *pieces(ref: string, size: number): AsyncGenerator<Uint8Array> {
    const read = this.storage.reader(ref);
    for (let at = 0; at < size; at += PIECE_BYTES) yield await read(at, PIECE_BYTES);
  }
}
