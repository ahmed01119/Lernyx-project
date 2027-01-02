import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DatabaseModule } from '../database/database.module.js';
import { FarStorageModule } from '../common/storage/far-storage.module.js';
import { MailModule } from '../common/mail/mail.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { ExamItemsAdapter } from '../modules/assessment/application/exam-items.adapter.js';
import { AssignmentRepository } from '../modules/assessment/infrastructure/assignment.repository.js';
import { ExamRepository } from '../modules/assessment/infrastructure/exam.repository.js';
import { AuditLogKeeper } from '../modules/admin/application/audit-log-keeper.js';
import { AuditLogWriter } from '../modules/admin/infrastructure/audit-log.writer.js';
import { AccessLookupModule } from '../modules/commerce/access-lookup.module.js';
import { InstallmentWatch } from '../modules/commerce/application/installment-watch.js';
import { EndingWatch } from '../modules/commerce/application/ending-watch.js';
import { WatchingKeeper } from '../modules/content/application/watching-keeper.js';
import { ReleaseWatch } from '../modules/content/application/release-watch.js';
import { LiveRepository } from '../modules/live/infrastructure/live.repository.js';
import { LIVE_ROOMS } from '../modules/live/application/live-rooms.port.js';
import { LiveRegister } from '../modules/live/application/live-register.js';
import { RecordingKeeper } from '../modules/live/application/recording-keeper.js';
import { LiveWatch } from '../modules/live/application/live-watch.js';
import { LiveKitRooms } from '../modules/live/infrastructure/livekit-rooms.js';
import { EXAM_ITEMS } from '../modules/content/application/exam-items.port.js';
import { ReleaseRepository } from '../modules/content/infrastructure/release.repository.js';
import { PHOTO_STORAGE } from '../modules/public-page/application/photo-storage.port.js';
import { LocalPhotoStorage } from '../modules/public-page/infrastructure/local-photo-storage.js';
import { NotificationsModule } from '../modules/notifications/notifications.module.js';
import { StaffRolesModule } from '../modules/workspaces/staff-roles.module.js';
import { HelpWatch } from '../modules/support/application/help-watch.js';
import { AiLedger } from '../modules/ai/application/ai-ledger.js';
import { FaqWatch } from '../modules/support/application/faq-watch.js';
import { FAQ_DRAFTER } from '../modules/support/application/faq-drafter.port.js';
import { faqDrafterFromEnv } from '../modules/support/infrastructure/faq.drafters.js';
import { FaqRepository } from '../modules/support/infrastructure/faq.repository.js';
import { HelpPictureStore } from '../modules/support/infrastructure/help-picture.store.js';
import { TicketRepository } from '../modules/support/infrastructure/ticket.repository.js';
import { MEDIA_STORAGE } from '../modules/content/application/media-storage.port.js';
import { LocalMediaStorage } from '../modules/content/infrastructure/local-media-storage.js';
import { MarkSignals } from '../modules/assessment/application/mark-signals.js';
import { StudySignals } from '../modules/content/application/study-signals.js';
import { AccountDirectory } from '../modules/identity/application/account-directory.js';
import { IdentityRepository } from '../modules/identity/infrastructure/identity.repository.js';
import { StudentMarks } from '../modules/assessment/application/student-marks.js';
import { ResultsRepository } from '../modules/assessment/infrastructure/results.repository.js';
import { CourseOrder } from '../modules/content/application/course-order.service.js';
import { OutlineItems } from '../modules/content/application/outline-items.service.js';
import { ContentRepository } from '../modules/content/infrastructure/content.repository.js';
import { LearningRepository } from '../modules/content/infrastructure/learning.repository.js';
import { MediaUsageModule } from '../modules/content/media-usage.module.js';
import { WeekMessenger } from '../modules/family/application/week-messenger.js';
import { WEEK_SENDER } from '../modules/family/application/week-sender.port.js';
import { WeekSummary } from '../modules/family/application/week-summary.js';
import { WeeklyWatch } from '../modules/family/application/weekly-watch.js';
import { WeekMessageRepository } from '../modules/family/infrastructure/week-message.repository.js';
import { weekSenderFromEnv } from '../modules/family/infrastructure/week.senders.js';
import { FamilyLookup } from '../modules/family/application/family-lookup.js';
import { FamilyRepository } from '../modules/family/infrastructure/family.repository.js';
import { AlertRules } from '../modules/learning/application/alert-rules.js';
import { SummaryKeeper } from '../modules/learning/application/summary-keeper.js';
import { SummaryRepository } from '../modules/learning/infrastructure/summary.repository.js';
import { QuestionDraftKeeper } from '../modules/assessment/application/question-draft-keeper.js';
import { QuestionDraftRepository } from '../modules/assessment/infrastructure/question-draft.repository.js';
import { AssistantKeeper } from '../modules/assistant/application/assistant-keeper.js';
import { ConversationRepository } from '../modules/assistant/infrastructure/conversation.repository.js';
import { AlertWatch } from '../modules/learning/application/alert-watch.js';
import { FollowupWatch } from '../modules/learning/application/followup-watch.js';
import { FollowupRepository } from '../modules/learning/infrastructure/followup.repository.js';
import { GroupClassWatch } from '../modules/centers/application/group-class-watch.js';
import { GroupClassRepository } from '../modules/centers/infrastructure/group-class.repository.js';
import { BookingSweeper } from '../modules/centers/application/booking-sweeper.js';
import { WaitlistEngine } from '../modules/centers/application/waitlist-engine.js';
import { BookingRepository } from '../modules/centers/infrastructure/booking.repository.js';
import { EnrollmentRepository } from '../modules/centers/infrastructure/enrollment.repository.js';
import { GroupRepository } from '../modules/centers/infrastructure/group.repository.js';
import { AttendanceCloser } from '../modules/centers/application/attendance-closer.js';
import { CenterAttendance } from '../modules/centers/application/center-attendance.js';
import { AttendanceRepository } from '../modules/centers/infrastructure/attendance.repository.js';
import { WaitlistRepository } from '../modules/centers/infrastructure/waitlist.repository.js';
import { PUSH_SENDER } from '../modules/notifications/application/push-sender.port.js';
import { PushMessenger } from '../modules/notifications/application/push-messenger.js';
import { pushSenderFromEnv } from '../modules/notifications/infrastructure/push.senders.js';
import { AccountErasureModule } from './account-erasure.module.js';
import { AuditLogReader } from '../modules/admin/infrastructure/audit-log.reader.js';
import { WrongCodes } from '../modules/commerce/infrastructure/wrong-codes.js';
import { Alerts } from './alerts.js';
import { BackupWatch } from './backup-watch.js';
import { JobLog } from './job-log.js';
import { PlatformWatch } from './platform-watch.js';
import { FileScanner } from './file-scanner.js';
import { FileMover } from './file-mover.js';
import { VideoSender } from './video-sender.js';
import {
  FILES_QUEUE,
  FilesProcessor,
  PUSH_QUEUE,
  PushProcessor,
  SCANS_QUEUE,
  ScansProcessor,
  ScheduleProcessor,
  ScheduleRegistrar,
  SCHEDULES_QUEUE,
  VIDEOS_QUEUE,
  VideosProcessor,
  WATCH_QUEUE,
  WatchProcessor,
} from './jobs.js';

/** BullMQ wants plain connection options; REDIS_URL holds them. */
export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname.replace(/^\[|\]$/g, ''),
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: Number(u.pathname.slice(1) || 0),
    tls: u.protocol === 'rediss:' ? {} : undefined,
    // Required by BullMQ workers: commands wait for the connection instead of failing.
    maxRetriesPerRequest: null,
  };
}

/**
 * The worker process (D46): jobs that run on a clock, apart from the API. It loads only what
 * those jobs need.
 */
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    StaffRolesModule,
    NotificationsModule,
    AccessLookupModule,
    AccountErasureModule,
    MailModule,
    FarStorageModule,
    // Storage used, what is to be scanned, and videos' copies.
    MediaUsageModule,
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ connection: redisConnection(env.REDIS_URL), prefix: 'lx-bull' }),
    }),
    BullModule.registerQueue(
      { name: SCHEDULES_QUEUE },
      { name: PUSH_QUEUE },
      { name: FILES_QUEUE },
      { name: SCANS_QUEUE },
      { name: VIDEOS_QUEUE },
      { name: WATCH_QUEUE },
    ),
  ],
  providers: [
    // Deleting by age (M11.6).
    WatchingKeeper,
    AuditLogKeeper,
    // Whether the nightly copy was made (M12.2).
    Alerts,
    BackupWatch,
    // Jobs that stopped, files that wait, codes being guessed, admins at night (M12.5).
    JobLog,
    AuditLogReader,
    WrongCodes,
    PlatformWatch,
    WatchProcessor,
    // Files a day old go to the far storage (M12.3).
    FileMover,
    FilesProcessor,
    // Malware scans (M12.3b).
    FileScanner,
    ScansProcessor,
    // Videos in several qualities (M12.3c).
    VideoSender,
    VideosProcessor,
    // The exam-items port alone: its module pulls in the public pages and all they import.
    ExamRepository,
    AssignmentRepository,
    LiveRepository,
    LocalPhotoStorage,
    { provide: PHOTO_STORAGE, useExisting: LocalPhotoStorage },
    ExamItemsAdapter,
    { provide: EXAM_ITEMS, useExisting: ExamItemsAdapter },
    // Help pictures live in the lesson-media storage (M4.3).
    LocalMediaStorage,
    { provide: MEDIA_STORAGE, useExisting: LocalMediaStorage },
    TicketRepository,
    HelpPictureStore,
    HelpWatch,
    // Common questions drafted with AI (M10.1).
    AiLedger,
    FaqRepository,
    { provide: FAQ_DRAFTER, inject: [ENV], useFactory: faqDrafterFromEnv },
    FaqWatch,
    ReleaseRepository,
    ReleaseWatch,
    EndingWatch,
    InstallmentWatch,
    // Live classes (M7.2): reminders, attendance, classes left open.
    LiveKitRooms,
    { provide: LIVE_ROOMS, useExisting: LiveKitRooms },
    AuditLogWriter,
    LiveRegister,
    RecordingKeeper,
    LiveWatch,
    // Follow-up (M4.4a): the rules, the signals they read, and names for due calls.
    IdentityRepository,
    AccountDirectory,
    StudySignals,
    MarkSignals,
    FollowupRepository,
    AlertRules,
    AlertWatch,
    SummaryRepository,
    SummaryKeeper,
    QuestionDraftRepository,
    QuestionDraftKeeper,
    // Conversations with the student's assistant (M10.4b).
    ConversationRepository,
    AssistantKeeper,
    FollowupWatch,
    // Waitlists (M5.5b): offers that ran out pass to the next one waiting.
    GroupRepository,
    EnrollmentRepository,
    WaitlistRepository,
    WaitlistEngine,
    // Booking requests (M5.5d): unanswered ones end after 7 days.
    BookingRepository,
    BookingSweeper,
    // Center groups' online sessions (M7.4).
    GroupClassRepository,
    GroupClassWatch,
    // Attendance closed an hour after each session (M5.6a).
    AttendanceRepository,
    AttendanceCloser,
    // Parents' weekly summaries (M6.2).
    FamilyRepository,
    // The parents of students absent from a center session (M5.6c).
    FamilyLookup,
    WeeklyWatch,
    // The same on WhatsApp (M6.3), with what the week is worked out from.
    ContentRepository,
    LearningRepository,
    CourseOrder,
    OutlineItems,
    ResultsRepository,
    StudentMarks,
    WeekSummary,
    // The week's center sessions, in the WhatsApp message (M5.6c).
    CenterAttendance,
    WeekMessageRepository,
    { provide: WEEK_SENDER, inject: [ENV], useFactory: weekSenderFromEnv },
    WeekMessenger,
    // Notifications on the phone (M11.3).
    { provide: PUSH_SENDER, inject: [ENV], useFactory: pushSenderFromEnv },
    PushMessenger,
    PushProcessor,
    ScheduleRegistrar,
    ScheduleProcessor,
  ],
})
export class WorkerModule {}
