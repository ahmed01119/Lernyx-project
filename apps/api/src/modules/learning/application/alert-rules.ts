import { Injectable } from '@nestjs/common';
import type { AlertRuleSetting } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { ruleValue, withDefaults } from '../domain/alerts.js';
import { FollowupRepository } from '../infrastructure/followup.repository.js';

/**
 * The teacher's alert rules (M4.4a), for this module and others (section 7.1): support asks how
 * long a help request may wait.
 */
@Injectable()
export class AlertRules {
  constructor(private readonly repo: FollowupRepository) {}

  async of(tx: Tx, workspaceId: string): Promise<AlertRuleSetting[]> {
    return withDefaults(await this.repo.rules(tx, workspaceId));
  }

  /**
   * Hours a help request may wait for the team in each workspace; missing when the teacher
   * switched the rule off. Across the platform (the worker's scope).
   */
  async helpWaitHours(tx: Tx, workspaceIds: string[]): Promise<Map<string, number>> {
    const saved = await this.repo.rulesOf(tx, workspaceIds, 'HELP_WAITING');
    const byWorkspace = new Map(saved.map((r) => [r.workspaceId, r]));
    const hours = new Map<string, number>();
    for (const id of workspaceIds) {
      const row = byWorkspace.get(id);
      const value = ruleValue(withDefaults(row ? [row] : []), 'HELP_WAITING');
      if (value !== undefined) hours.set(id, value);
    }
    return hours;
  }
}
