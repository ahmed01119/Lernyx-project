import { Injectable } from '@nestjs/common';
import type { AccessGrant, AccessTarget } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { StudentUsage } from '../../workspaces/application/student-usage.port.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import { toGrant } from './access.service.js';
import { CodeRepository } from '../infrastructure/code.repository.js';
import { PaymentRepository } from '../infrastructure/payment.repository.js';

export interface StudentHolding {
  workspaceId: string;
  target: AccessTarget;
  /** Its last day; null when it never ends. */
  endsOn: string | null;
  /** Books: the edition it was given for (M9.2). */
  edition: number | null;
  /** Not ended. */
  current: boolean;
}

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

  /** Students with live access to each course, for telling them about new items (M4.2). */
  courseHolders(tx: Tx, courseIds: string[]): Promise<Map<string, string[]>> {
    return this.repo.courseHolders(tx, courseIds);
  }

  /** Live course grants of the scoped workspace per student and course (M4.4a follow-up). */
  activeCourses(tx: Tx) {
    return this.repo.activeCourses(tx);
  }

  /** A student's grants in the scoped workspace, ended ones too, newest first (M4.4b). */
  async studentGrants(tx: Tx, studentUserId: string): Promise<AccessGrant[]> {
    return (await this.repo.list(tx, 200, undefined, studentUserId)).map(toGrant);
  }

  /** Workspaces with students now, across the platform (the worker's scope). */
  workspacesWithStudents(tx: Tx): Promise<string[]> {
    return this.repo.workspacesWithStudents(tx);
  }

  /**
   * The student's live access to a target: its last day (null: never ends), and a book's edition it
   * was given for (M9.2); or undefined.
   */
  async holding(
    tx: Tx,
    studentUserId: string,
    target: AccessTarget,
  ): Promise<{ endsOn: string | null; edition: number | null } | undefined> {
    const grant = await this.repo.currentFor(tx, studentUserId, target);
    return grant ? { endsOn: grant.endsOn, edition: grant.edition } : undefined;
  }

  /** True once the student was given the target, ended or not, unless it was taken back. */
  everHeld(tx: Tx, studentUserId: string, target: AccessTarget): Promise<boolean> {
    return this.repo.everHeld(tx, studentUserId, target);
  }

  /**
   * Everything a student holds or held with any teacher, once each, newest first (M2.4a). Runs in
   * the student's own scope, outside any workspace.
   */
  async everythingOf(tx: Tx, studentUserId: string, limit: number): Promise<StudentHolding[]> {
    const found = new Map<string, StudentHolding>();
    for (const g of await this.repo.ofStudent(tx, studentUserId, limit)) {
      const target: AccessTarget = g.courseId
        ? { kind: 'COURSE', id: g.courseId }
        : { kind: 'BOOK', id: g.bookId! };
      const seen = found.get(target.id);
      const { workspaceId, endsOn, edition, current } = g;
      if (!seen) found.set(target.id, { workspaceId, target, endsOn, edition, current });
      // Given again after it ended: the live one counts, else the one that lasted longest.
      else if (!seen.current && (current || (endsOn ?? '') > (seen.endsOn ?? ''))) {
        Object.assign(seen, { endsOn, edition, current });
      }
    }
    return [...found.values()];
  }

  /** Students holding the target now (M3.3b: who has not sat an exam yet). */
  holders(tx: Tx, target: AccessTarget): Promise<string[]> {
    return this.repo.currentHolders(tx, target);
  }

  /** Students holding a book now, given for an edition older than this one (M9.2). */
  holdersBefore(tx: Tx, bookId: string, edition: number): Promise<string[]> {
    return this.repo.holdersBefore(tx, bookId, edition);
  }

  /** Students holding a book now, by the edition they were given (M9.2). */
  readersByEdition(tx: Tx, bookId: string): Promise<{ edition: number; readers: number }[]> {
    return this.repo.readersByEdition(tx, bookId);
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
