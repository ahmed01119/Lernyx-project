import { Global, Module } from '@nestjs/common';
import { MEDIA_USAGE } from '../workspaces/application/media-usage.port.js';
import { BUNNY_STREAM, bunnyStreamFromEnv } from '../../common/video/bunny-stream.js';
import { ENV } from '../../config/config.module.js';
import { FileScans } from './application/file-scans.js';
import { VideoStreams } from './application/video-streams.js';
import { FileScanRepository } from './infrastructure/file-scan.repository.js';
import { MediaRepository } from './infrastructure/media.repository.js';
import { VideoStreamRepository } from './infrastructure/video-stream.repository.js';

/**
 * Global so the workspaces module can count storage without importing content (no cycle), and so
 * that whoever stores a file notes it for scanning (M12.3b). The worker finds here what it needs to
 * send videos (M12.3c).
 */
@Global()
@Module({
  providers: [
    MediaRepository,
    FileScanRepository,
    FileScans,
    VideoStreamRepository,
    VideoStreams,
    { provide: BUNNY_STREAM, inject: [ENV], useFactory: bunnyStreamFromEnv },
    { provide: MEDIA_USAGE, useExisting: MediaRepository },
  ],
  exports: [
    MediaRepository,
    FileScanRepository,
    FileScans,
    VideoStreamRepository,
    VideoStreams,
    BUNNY_STREAM,
    MEDIA_USAGE,
  ],
})
export class MediaUsageModule {}
