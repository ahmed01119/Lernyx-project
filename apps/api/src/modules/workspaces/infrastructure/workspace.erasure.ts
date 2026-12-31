import { Injectable } from '@nestjs/common';
import { ERASED_NAME } from '@edu/shared';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import {
  workspaceInvitations,
  workspaceMembers,
  workspaces,
  workspaceStudents,
} from './workspaces.schema.js';

/** An erased account leaves every team and every teacher's list (M11.2). */
@Injectable()
export class WorkspaceErasure implements PersonalDataHolder {
  async erase(tx: Tx, { id, email }: ErasedPerson): Promise<void> {
    const left = { status: 'REMOVED' as const, removedAt: sql`now()` };
    await tx
      .update(workspaceMembers)
      .set(left)
      .where(and(eq(workspaceMembers.userId, id), ne(workspaceMembers.status, 'REMOVED')));
    await tx
      .update(workspaceStudents)
      .set(left)
      .where(and(eq(workspaceStudents.studentUserId, id), eq(workspaceStudents.status, 'ACTIVE')));
    await tx
      .update(workspaceInvitations)
      .set({
        email: 'erased',
        status: sql`case when ${workspaceInvitations.status} = 'PENDING' then 'REVOKED' else ${workspaceInvitations.status} end`,
      })
      .where(
        or(
          eq(workspaceInvitations.acceptedByUserId, id),
          email ? eq(workspaceInvitations.email, email) : undefined,
        ),
      );
    // Only refused applications are left to them: an owner cannot close the account.
    await tx
      .update(workspaces)
      .set({ name: ERASED_NAME, contactPhone: null, deletedAt: sql`now()` })
      .where(eq(workspaces.ownerUserId, id));
  }
}
