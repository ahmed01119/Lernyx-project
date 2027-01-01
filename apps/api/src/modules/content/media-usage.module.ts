import { Global, Module } from '@nestjs/common';
import { MEDIA_USAGE } from '../workspaces/application/media-usage.port.js';
import { FileScans } from './application/file-scans.js';
import { FileScanRepository } from './infrastructure/file-scan.repository.js';
import { MediaRepository } from './infrastructure/media.repository.js';

/**
 * Global so the workspaces module can count storage without importing content (no cycle), and so
 * that whoever stores a file notes it for scanning (M12.3b).
 */
@Global()
@Module({
  providers: [
    MediaRepository,
    FileScanRepository,
    FileScans,
    { provide: MEDIA_USAGE, useExisting: MediaRepository },
  ],
  exports: [MediaRepository, FileScanRepository, FileScans, MEDIA_USAGE],
})
export class MediaUsageModule {}
