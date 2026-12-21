import { Injectable } from '@nestjs/common';
import { subscriptionAllowsWrites } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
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
  ) {}

  async check(tx: Tx, workspaceId: string, studentUserId: string): Promise<PlaceCheck> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    const limit = plan.limits.maxStudents;
    if (!subscriptionAllowsWrites(plan.state)) return { state: 'ENDED', used: 0, limit };
    if (await this.access.isActiveStudent(tx, studentUserId)) {
      return { state: 'OK', used: 0, limit };
    }
    const used = await this.access.countActiveStudents(tx, workspaceId);
    return { state: used >= limit ? 'FULL' : 'OK', used, limit };
  }
}
