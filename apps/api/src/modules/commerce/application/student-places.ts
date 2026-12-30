import { HttpStatus, Injectable } from '@nestjs/common';
import { subscriptionAllowsWrites } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { WorkspaceStudents } from '../../workspaces/application/workspace-students.js';
import { AccessRepository } from '../infrastructure/access.repository.js';

export interface PlaceCheck {
  /** `ENDED`: the plan is past its grace period (D26). `FULL`: no place for a new student (D25). */
  state: 'OK' | 'ENDED' | 'FULL';
  used: number;
  limit: number;
}

/**
 * Whether the teacher's plan has a place for a student who buys something. Students who already
 * hold access keep their place, so a full plan never stops them from buying more. Callers that go
 * on to give access hold the workspace's grants lock first.
 */
@Injectable()
export class StudentPlaces {
  constructor(
    private readonly access: AccessRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly students: WorkspaceStudents,
  ) {}

  /** Refuses with the reason when the student is banned or has no place. */
  async require(tx: Tx, workspaceId: string, studentUserId: string): Promise<void> {
    if (await this.students.isBanned(tx, workspaceId, studentUserId)) {
      throw new AppError('STUDENT_BANNED', HttpStatus.FORBIDDEN);
    }
    const place = await this.check(tx, workspaceId, studentUserId);
    if (place.state === 'ENDED') {
      throw new AppError('SUBSCRIPTION_INACTIVE', HttpStatus.FORBIDDEN);
    }
    if (place.state === 'FULL') {
      throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
        extensions: { resource: 'students', used: place.used, limit: place.limit },
      });
    }
  }

  /** For a gift (M8.4): whoever uses it may be a new student, so the payer's own place says nothing. */
  async checkNew(tx: Tx, workspaceId: string): Promise<PlaceCheck> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    const limit = plan.limits.maxStudents;
    if (!subscriptionAllowsWrites(plan.state)) return { state: 'ENDED', used: 0, limit };
    const used = await this.access.countActiveStudents(tx, workspaceId);
    return { state: used >= limit ? 'FULL' : 'OK', used, limit };
  }

  async check(tx: Tx, workspaceId: string, studentUserId: string): Promise<PlaceCheck> {
    const place = await this.checkNew(tx, workspaceId);
    if (place.state !== 'FULL') return place;
    return (await this.access.isActiveStudent(tx, studentUserId))
      ? { ...place, state: 'OK' }
      : place;
  }
}
