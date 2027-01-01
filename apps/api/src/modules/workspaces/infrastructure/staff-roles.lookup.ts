import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type { StaffRolesLookup } from '../../identity/application/staff-roles.port.js';
import { WorkspacesRepository } from './workspaces.repository.js';

/** Tells identity whether an account is a teacher or an assistant (device limit, session length). */
@Injectable()
export class WorkspacesStaffRolesLookup implements StaffRolesLookup {
  constructor(private readonly repo: WorkspacesRepository) {}

  async rolesOf(tx: Tx, userId: string): Promise<{ isTeacher: boolean; isAssistant: boolean }> {
    // Sign-in transactions run before the user is in scope; membership rows are readable by their user.
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return this.repo.staffRolesOf(tx, userId);
  }

  ownsWorkspace(tx: Tx, userId: string): Promise<boolean> {
    return this.repo.ownsLiveWorkspace(tx, userId);
  }
}
