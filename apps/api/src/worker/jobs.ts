import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { EndingWatch } from '../modules/commerce/application/ending-watch.js';
import { ReleaseWatch } from '../modules/content/application/release-watch.js';
import { HelpWatch } from '../modules/support/application/help-watch.js';

export const SCHEDULES_QUEUE = 'schedules';

/** Jobs that run on a clock (D46: BullMQ in the worker). One run at a time across workers. */
export const SCHEDULES = {
  /** New lessons, exams and assignments visible to students (M4.2). */
  'release-watch': 60_000,
  /** Access ending within a few days (M4.2). */
  'ending-watch': 3_600_000,
  /** Help requests left unanswered by the student, and old pictures (M4.3). */
  'help-watch': 3_600_000,
} as const;
type ScheduleName = keyof typeof SCHEDULES;

/** Registers the clock once the worker starts (idempotent: a restart replaces it). */
@Injectable()
export class ScheduleRegistrar implements OnApplicationBootstrap {
  constructor(@InjectQueue(SCHEDULES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    for (const [name, every] of Object.entries(SCHEDULES)) {
      await this.queue.upsertJobScheduler(
        name,
        { every },
        { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
      );
    }
  }
}

@Processor(SCHEDULES_QUEUE)
export class ScheduleProcessor extends WorkerHost {
  private readonly logger = new Logger(ScheduleProcessor.name);

  constructor(
    private readonly releases: ReleaseWatch,
    private readonly endings: EndingWatch,
    private readonly help: HelpWatch,
  ) {
    super();
  }

  async process(job: Job): Promise<number> {
    const name = job.name as ScheduleName;
    const run = {
      'release-watch': () => this.releases.run(),
      'ending-watch': () => this.endings.run(),
      'help-watch': () => this.help.run(),
    }[name];
    const done = await run();
    if (done > 0) this.logger.log(`${name}: ${done}`);
    return done;
  }
}
