import { Injectable } from '@nestjs/common';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bookBundles } from './book.schema.js';
import { type FileScanRow, fileScans, mediaAssets } from './media.schema.js';

export type NewScan = Pick<FileScanRow, 'ref' | 'workspaceId'> &
  Partial<Pick<FileScanRow, 'senderUserId' | 'fileName'>>;

/** Data access for the malware scans of files, secured by workspace like the files. */
@Injectable()
export class FileScanRepository {
  /** Does nothing for a file that is known already. */
  async add(tx: Tx, scan: NewScan): Promise<void> {
    await tx.insert(fileScans).values(scan).onConflictDoNothing();
  }

  async find(tx: Tx, ref: string): Promise<FileScanRow | undefined> {
    const [row] = await tx.select().from(fileScans).where(eq(fileScans.ref, ref));
    return row;
  }

  /** Oldest first, after those never tried: one the scanner chokes on holds up no other. */
  waiting(tx: Tx, limit: number): Promise<FileScanRow[]> {
    return tx
      .select()
      .from(fileScans)
      .where(eq(fileScans.state, 'WAITING'))
      .orderBy(asc(fileScans.tries), asc(fileScans.createdAt))
      .limit(limit);
  }

  /** How many have waited since before `before`. */
  waitingSince(tx: Tx, before: Date): Promise<number> {
    return tx.$count(
      fileScans,
      and(eq(fileScans.state, 'WAITING'), lt(fileScans.createdAt, before)),
    );
  }

  async tried(tx: Tx, ref: string): Promise<void> {
    await tx
      .update(fileScans)
      .set({ tries: sql`least(${fileScans.tries} + 1, 1000)` })
      .where(eq(fileScans.ref, ref));
  }

  /** False when it is not waiting any more. */
  async decide(
    tx: Tx,
    ref: string,
    result: { state: 'CLEAN' } | { state: 'INFECTED'; found: string },
  ): Promise<boolean> {
    const rows = await tx
      .update(fileScans)
      .set({ ...result, scannedAt: sql`now()` })
      .where(and(eq(fileScans.ref, ref), eq(fileScans.state, 'WAITING')))
      .returning({ ref: fileScans.ref });
    return rows.length > 0;
  }

  async forget(tx: Tx, ref: string): Promise<void> {
    await tx.delete(fileScans).where(eq(fileScans.ref, ref));
  }

  /** The file failed: its owner sees that, and what was cut from it goes. Returns those keys. */
  async fail(tx: Tx, ref: string): Promise<string[]> {
    const assets = await tx
      .update(mediaAssets)
      .set({ status: 'FAILED' })
      .where(eq(mediaAssets.providerRef, ref))
      .returning({ id: mediaAssets.id });
    const cut: string[] = [];
    for (const { id } of assets) {
      const rows = await tx
        .delete(bookBundles)
        .where(eq(bookBundles.mediaAssetId, id))
        .returning({ ref: bookBundles.ref });
      cut.push(...rows.map((row) => row.ref));
    }
    return cut;
  }
}
