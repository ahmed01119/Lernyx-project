import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PushDevice } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService } from '../../../database/database.service.js';
import { PushRepository } from '../infrastructure/push.repository.js';

/** The phone the app runs on, and whether it takes notifications (M11.3). */
@Injectable()
export class PushService {
  /** Until Firebase is set up, the app does not ask the person for permission. */
  readonly available: boolean;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: PushRepository,
    @Inject(ENV) env: Env,
  ) {
    this.available = env.PUSH_MODE !== 'off';
  }

  async register(device: PushDevice): Promise<void> {
    const { userId, sessionId, platform } = this.phone();
    await this.database.transaction(
      (tx) => this.repo.register(tx, { ...device, userId, sessionId, platform }),
      { platformAdmin: true },
    );
  }

  async remove(): Promise<void> {
    const { userId, sessionId } = this.phone();
    await this.database.transaction((tx) => this.repo.remove(tx, userId, sessionId), { userId });
  }

  private phone() {
    const { userId, sessionId, app } = requestContext.get() ?? {};
    if (!userId || !sessionId) throw new Error('No signed-in user');
    if (!app) throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    return { userId, sessionId, platform: app.platform };
  }
}
