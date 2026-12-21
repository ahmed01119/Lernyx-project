import { Injectable } from '@nestjs/common';
import type { AccessTarget } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { StudentUsage } from '../../workspaces/application/student-usage.port.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { CodeRepository } from '../infrastructure/code.repository.js';
import { PaymentRepository } from '../infrastructure/payment.repository.js';

/**
 * What other modules may ask about access (section 7.1): whether a student holds a course, whether
 * a course or book has holders, and how many active students a workspace has. Methods run in the
 * caller's transaction, scoped to the workspace.
 */
@Injectable()
export class AccessLookup implements StudentUsage {
  constructor(
    private readonly repo: AccessRepository,
    private readonly codes: CodeRepository,
    private readonly payments: PaymentRepository,
  ) {}

  /** The student's live access to a target: its last day (null: never ends), or undefined. */
  async holding(
    tx: Tx,
    studentUserId: string,
    target: AccessTarget,
  ): Promise<{ endsOn: string | null } | undefined> {
    const grant = await this.repo.currentFor(tx, studentUserId, target);
    return grant ? { endsOn: grant.endsOn } : undefined;
  }

  /** True once anyone was given the target and not revoked: it can no longer go back to draft. */
  hasHolders(tx: Tx, target: AccessTarget): Promise<boolean> {
    return this.repo.hasHolders(tx, target);
  }

  /** True while a code for the target can still be used: it may not be deleted. */
  hasOpenCodes(tx: Tx, target: AccessTarget): Promise<boolean> {
    return this.codes.hasOpenCodes(tx, target);
  }

  /** True while a receipt for the target waits for an answer: it may not be deleted (M2.3). */
  hasPendingReceipts(tx: Tx, target: AccessTarget): Promise<boolean> {
    return this.payments.hasPending(tx, target);
  }

  /** Whether the teacher takes transfers: they have an open account (M2.3). */
  async takesTransfers(tx: Tx, workspaceId: string): Promise<boolean> {
    return (await this.payments.accounts(tx, workspaceId, true)).length > 0;
  }

  countActiveStudents(tx: Tx, workspaceId: string): Promise<number> {
    return this.repo.countActiveStudents(tx, workspaceId);
  }
}
