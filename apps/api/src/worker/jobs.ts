import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { InstallmentWatch } from '../modules/commerce/application/installment-watch.js';
import { EndingWatch } from '../modules/commerce/application/ending-watch.js';
import { AuditLogKeeper } from '../modules/admin/application/audit-log-keeper.js';
import { WatchingKeeper } from '../modules/content/application/watching-keeper.js';
import { ReleaseWatch } from '../modules/content/application/release-watch.js';
import { WeekMessenger } from '../modules/family/application/week-messenger.js';
import { WeeklyWatch } from '../modules/family/application/weekly-watch.js';
import { LiveWatch } from '../modules/live/application/live-watch.js';
import { SummaryKeeper } from '../modules/learning/application/summary-keeper.js';
import { QuestionDraftKeeper } from '../modules/assessment/application/question-draft-keeper.js';
import { AccountKeeper } from '../modules/identity/application/account-keeper.js';
import { AssistantKeeper } from '../modules/assistant/application/assistant-keeper.js';
import { AlertWatch } from '../modules/learning/application/alert-watch.js';
import { FollowupWatch } from '../modules/learning/application/followup-watch.js';
import { HelpWatch } from '../modules/support/application/help-watch.js';
import { FaqWatch } from '../modules/support/application/faq-watch.js';
import { GroupClassWatch } from '../modules/centers/application/group-class-watch.js';
import { PushMessenger } from '../modules/notifications/application/push-messenger.js';
import { BookingSweeper } from '../modules/centers/application/booking-sweeper.js';
import { WaitlistEngine } from '../modules/centers/application/waitlist-engine.js';
import { AttendanceCloser } from '../modules/centers/application/attendance-closer.js';
import { FileScanner } from './file-scanner.js';
import { FileMover } from './file-mover.js';
import { VideoSender } from './video-sender.js';
import { BackupWatch } from './backup-watch.js';
import { JobLog, lateAfter, type Repeat } from './job-log.js';
import { PlatformWatch } from './platform-watch.js';

export const SCHEDULES_QUEUE = 'schedules';
/** Apart from the others: a class that started does not wait behind a long job (M11.3). */
export const PUSH_QUEUE = 'push';
const PUSH_EVERY_MS = 10_000;
/** Apart too: a long video on its way does not hold up a class's reminder (M12.3). */
export const FILES_QUEUE = 'files';
const FILES_EVERY_MS = 1_800_000;
/** A teacher opens a hand-in moments after it comes: it is scanned by then (M12.3b). */
export const SCANS_QUEUE = 'scans';
const SCANS_EVERY_MS = 5_000;
/** Sending a long video takes minutes, and nothing else should wait for it (M12.3c). */
export const VIDEOS_QUEUE = 'videos';
const VIDEOS_EVERY_MS = 60_000;
/** What watches over the others does not wait behind one that hangs (M12.5). */
export const WATCH_QUEUE = 'watch';
const WATCH_EVERY_MS = 60_000;

const HOURLY = { every: 3_600_000 };

/**
 * Jobs that run on a clock (D46: BullMQ in the worker): every few milliseconds, or at a time of
 * day on Cairo's clock. One run at a time across workers.
 */
export const SCHEDULES = {
  /** New lessons, exams and assignments visible to students (M4.2). */
  'release-watch': { every: 60_000 },
  /** Live classes: reminders, who is in each open room, and classes left open (M7.2). */
  'live-watch': { every: 60_000 },
  /** The same for center groups' online sessions (M7.4). */
  'group-class-watch': { every: 60_000 },
  /** Access ending within a few days (M4.2). */
  'ending-watch': HOURLY,
  /** Parts of a price due soon, or just missed (M8.3). */
  'installment-watch': HOURLY,
  /** Help requests left unanswered by the student, waiting too long for the team, old pictures. */
  'help-watch': HOURLY,
  /** Common questions drafted with AI: what came back, then what is due this week (M10.1). */
  'faq-watch': HOURLY,
  /** The follow-up rules, every morning at 7 (M4.4a). */
  'alert-watch': { pattern: '0 7 * * *', tz: 'Africa/Cairo' },
  /** Students' summaries older than 90 days are deleted (M10.2). */
  'summary-keeper': { pattern: '0 4 * * *', tz: 'Africa/Cairo' },
  /** Questions drafted with AI and left for a week are deleted (M10.3a). */
  'question-draft-keeper': { pattern: '10 4 * * *', tz: 'Africa/Cairo' },
  /** Conversations with the assistant: past their days, or the parent turned it off (M10.4b). */
  'assistant-keeper': HOURLY,
  /** Accounts closed by their owners 30 days ago are erased (M11.2). */
  'account-keeper': HOURLY,
  /** Times videos were played, after 12 months (M11.6). */
  'watching-keeper': { pattern: '20 4 * * *', tz: 'Africa/Cairo' },
  /** Months of the activity log over 3 years old (M11.6). */
  'audit-log-keeper': { pattern: '30 4 * * *', tz: 'Africa/Cairo' },
  /** Whether last night's backup was made, with an email if not (M12.2). */
  'backup-watch': HOURLY,
  /** Follow-up calls now due (M4.4a). */
  'followup-watch': HOURLY,
  /** Places offered from a waitlist whose 24 hours ran out pass to the next (M5.5b). */
  'waitlist-watch': { every: 600_000 },
  /** Booking requests nobody answered in 7 days end (M5.5d). */
  'booking-watch': HOURLY,
  /** Sessions ended an hour ago: online visits become marks, the rest absent (M5.6a). */
  'attendance-watch': { every: 600_000 },
  /** Parents' weekly summaries, Saturday at 9; Sunday again in case the worker was down (M6.2). */
  'family-week': { pattern: '0 9 * * 6,0', tz: 'Africa/Cairo' },
  /** The same on WhatsApp for those who asked, a part at a time in daytime (M6.3). */
  'family-week-messages': { pattern: '*/5 9-20 * * 6,0', tz: 'Africa/Cairo' },
} as const satisfies Record<string, Repeat>;
type ScheduleName = keyof typeof SCHEDULES;

/** How long after its last good run each job is late. Long files take their time. */
const LATE_AFTER = new Map<string, number>([
  ...Object.entries(SCHEDULES).map(([name, repeat]) => [name, lateAfter(repeat)] as const),
  [PUSH_QUEUE, lateAfter({ every: PUSH_EVERY_MS })],
  [SCANS_QUEUE, lateAfter({ every: SCANS_EVERY_MS })],
  [FILES_QUEUE, 6 * HOURLY.every],
  [VIDEOS_QUEUE, 6 * HOURLY.every],
]);

/** Registers the clock once the worker starts (idempotent: a restart replaces it). */
@Injectable()
export class ScheduleRegistrar implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(SCHEDULES_QUEUE) private readonly queue: Queue,
    @InjectQueue(PUSH_QUEUE) private readonly push: Queue,
    @InjectQueue(FILES_QUEUE) private readonly files: Queue,
    @InjectQueue(SCANS_QUEUE) private readonly scans: Queue,
    @InjectQueue(VIDEOS_QUEUE) private readonly videos: Queue,
    @InjectQueue(WATCH_QUEUE) private readonly watch: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const queues: [Queue, number][] = [
      [this.push, PUSH_EVERY_MS],
      [this.files, FILES_EVERY_MS],
      [this.scans, SCANS_EVERY_MS],
      [this.videos, VIDEOS_EVERY_MS],
      [this.watch, WATCH_EVERY_MS],
    ];
    for (const [queue, every] of queues) {
      await queue.upsertJobScheduler(
        queue.name,
        { every },
        { name: queue.name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
      );
    }
    for (const [name, repeat] of Object.entries(SCHEDULES)) {
      await this.queue.upsertJobScheduler(name, repeat, {
        name,
        opts: { removeOnComplete: 100, removeOnFail: 500 },
      });
    }
  }
}

@Processor(SCHEDULES_QUEUE)
export class ScheduleProcessor extends WorkerHost {
  private readonly logger = new Logger(ScheduleProcessor.name);

  constructor(
    private readonly releases: ReleaseWatch,
    private readonly endings: EndingWatch,
    private readonly installments: InstallmentWatch,
    private readonly live: LiveWatch,
    private readonly groupClasses: GroupClassWatch,
    private readonly help: HelpWatch,
    private readonly faqs: FaqWatch,
    private readonly summaries: SummaryKeeper,
    private readonly questionDrafts: QuestionDraftKeeper,
    private readonly assistant: AssistantKeeper,
    private readonly closedAccounts: AccountKeeper,
    private readonly watching: WatchingKeeper,
    private readonly auditLog: AuditLogKeeper,
    private readonly backups: BackupWatch,
    private readonly alerts: AlertWatch,
    private readonly followups: FollowupWatch,
    private readonly waitlists: WaitlistEngine,
    private readonly bookings: BookingSweeper,
    private readonly attendance: AttendanceCloser,
    private readonly weeks: WeeklyWatch,
    private readonly weekMessages: WeekMessenger,
    private readonly log: JobLog,
  ) {
    super();
  }

  async process(job: Job): Promise<number> {
    const name = job.name as ScheduleName;
    const run = {
      'release-watch': () => this.releases.run(),
      'live-watch': () => this.live.run(),
      'group-class-watch': () => this.groupClasses.run(),
      'ending-watch': () => this.endings.run(),
      'installment-watch': () => this.installments.run(),
      'help-watch': () => this.help.run(),
      'faq-watch': () => this.faqs.run(),
      'summary-keeper': () => this.summaries.run(),
      'question-draft-keeper': () => this.questionDrafts.run(),
      'assistant-keeper': () => this.assistant.run(),
      'account-keeper': () => this.closedAccounts.run(),
      'watching-keeper': () => this.watching.run(),
      'audit-log-keeper': () => this.auditLog.run(),
      'backup-watch': () => this.backups.run(),
      'alert-watch': () => this.alerts.run(),
      'followup-watch': () => this.followups.run(),
      'waitlist-watch': () => this.waitlists.sweep(),
      'booking-watch': () => this.bookings.sweep(),
      'attendance-watch': () => this.attendance.run(),
      'family-week': () => this.weeks.run(),
      'family-week-messages': () => this.weekMessages.run(),
    }[name];
    const done = await this.log.run(name, run);
    if (done > 0) this.logger.log(`${name}: ${done}`);
    return done;
  }
}

/** Notifications on the phone (M11.3), every few seconds. */
@Processor(PUSH_QUEUE)
export class PushProcessor extends WorkerHost {
  constructor(
    private readonly messenger: PushMessenger,
    private readonly log: JobLog,
  ) {
    super();
  }

  process(): Promise<number> {
    return this.log.run(PUSH_QUEUE, () => this.messenger.run());
  }
}

/** Files on their way to the far storage (M12.3). */
@Processor(FILES_QUEUE)
export class FilesProcessor extends WorkerHost {
  constructor(
    private readonly mover: FileMover,
    private readonly log: JobLog,
  ) {
    super();
  }

  process(): Promise<number> {
    return this.log.run(FILES_QUEUE, () => this.mover.run());
  }
}

/** Malware scans of new files (M12.3b). */
@Processor(SCANS_QUEUE)
export class ScansProcessor extends WorkerHost {
  constructor(
    private readonly scanner: FileScanner,
    private readonly log: JobLog,
  ) {
    super();
  }

  process(): Promise<number> {
    return this.log.run(SCANS_QUEUE, () => this.scanner.run());
  }
}

/** Videos on their way to Bunny Stream (M12.3c). */
@Processor(VIDEOS_QUEUE)
export class VideosProcessor extends WorkerHost {
  constructor(
    private readonly sender: VideoSender,
    private readonly log: JobLog,
  ) {
    super();
  }

  process(): Promise<number> {
    return this.log.run(VIDEOS_QUEUE, () => this.sender.run());
  }
}

/** The platform itself (M12.5): jobs that stopped, and what an outsider might be trying. */
@Processor(WATCH_QUEUE)
export class WatchProcessor extends WorkerHost {
  constructor(private readonly platform: PlatformWatch) {
    super();
  }

  process(): Promise<number> {
    return this.platform.run(LATE_AFTER);
  }
}
