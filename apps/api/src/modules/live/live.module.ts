import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { LIVE_ROOMS } from './application/live-rooms.port.js';
import { LiveRegister } from './application/live-register.js';
import { LiveSignals } from './application/live-signals.js';
import { LiveRecordingsService } from './application/live-recordings.service.js';
import { LiveService } from './application/live.service.js';
import { RecordingKeeper } from './application/recording-keeper.js';
import { LiveKitRooms } from './infrastructure/livekit-rooms.js';
import { LiveController, StudentLiveController } from './interface/live.controller.js';

// Live module (section 7.1, M7): live classes in courses, given in the platform's own room.
// Its repository comes from the global ExamItemsModule, which shows classes in the outline.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, PublicPageModule, IdentityModule],
  controllers: [LiveController, StudentLiveController],
  providers: [
    LiveService,
    LiveRegister,
    LiveSignals,
    LiveRecordingsService,
    RecordingKeeper,
    LiveKitRooms,
    { provide: LIVE_ROOMS, useExisting: LiveKitRooms },
  ],
  // Center groups meet in the same rooms (M7.4).
  exports: [LIVE_ROOMS, LiveSignals],
})
export class LiveModule {}
