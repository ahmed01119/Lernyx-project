import { Global, Module } from '@nestjs/common';
import { MEDIA_USAGE } from '../workspaces/application/media-usage.port.js';
import { MediaRepository } from './infrastructure/media.repository.js';

/** Global so the workspaces module can count storage without importing content (no cycle). */
@Global()
@Module({
  providers: [MediaRepository, { provide: MEDIA_USAGE, useExisting: MediaRepository }],
  exports: [MediaRepository, MEDIA_USAGE],
})
export class MediaUsageModule {}
