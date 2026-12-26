import { Injectable } from '@nestjs/common';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { findCases, planAlerts, ruleValue } from '../domain/alerts.js';
import { FollowupRepository } from '../infrastructure/followup.repository.js';
import { AlertRules } from './alert-rules.js';

/**
 * Run by the worker every morning at 7 on Cairo's clock (M4.4a): works out each teacher's alert
 * rules, opens alerts for new cases, refreshes open ones and closes those whose cause went. The
 * team holding `learning.alert.view` hears once how many students are new to the list. Each
 * workspace runs in its own transaction and scope.
 */
@Injectable()
export class AlertWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FollowupRepository,
    private readonly rules: AlertRules,
    private readonly access: AccessLookup,
    private readonly study: StudySignals,
    private readonly marks: MarkSignals,
    private readonly notifier: Notifier,
  ) {}

  async run(now = new Date()): Promise<number> {
    const workspaces = await this.database.transaction(
      async (tx) => [
        ...new Set([
          ...(await this.access.workspacesWithStudents(tx)),
          ...(await this.repo.workspacesWithOpen(tx)),
        ]),
      ],
      { platformAdmin: true },
    );
    let opened = 0;
    for (const workspaceId of workspaces) {
      opened += await this.database.transaction((tx) => this.workspace(tx, workspaceId, now), {
        workspaceId,
      });
    }
    return opened;
  }

  /** One teacher's morning; returns the alerts opened. */
  async workspace(tx: Tx, workspaceId: string, now: Date): Promise<number> {
    const rules = await this.rules.of(tx, workspaceId);
    const grants = await this.access.activeCourses(tx);
    const held = grants.map((g) => ({
      studentUserId: g.studentUserId,
      courseId: g.courseId,
      since: g.since,
    }));
    const watching =
      ruleValue(rules, 'INACTIVE') !== undefined || ruleValue(rules, 'BEHIND') !== undefined;
    const states = watching ? await this.study.states(tx, held) : [];
    const stateOf = new Map(states.map((s) => [`${s.studentUserId}:${s.courseId}`, s]));
    const low = ruleValue(rules, 'LOW_SCORE');
    const cases = findCases(
      rules,
      grants.map((g) => {
        const s = stateOf.get(`${g.studentUserId}:${g.courseId}`);
        return {
          ...g,
          lastAt: s?.lastAt ?? null,
          remaining: s?.remaining ?? 0,
          behind: s?.behind ?? 0,
        };
      }),
      ruleValue(rules, 'MISSED_EXAM') !== undefined ? await this.marks.missed(tx, held) : [],
      low !== undefined ? await this.marks.low(tx, held, low) : [],
      now,
    );
    const plan = planAlerts(cases, await this.repo.kept(tx, workspaceId));
    await this.repo.openAlerts(tx, workspaceId, plan.open);
    for (const r of plan.refresh) await this.repo.refresh(tx, r.id, r.found);
    await this.repo.resolveByCause(tx, plan.resolve);
    await this.repo.markGone(tx, plan.gone);
    const students = new Set(plan.open.map((c) => c.studentUserId)).size;
    if (students > 0) {
      await this.notifier.notifyTeam(tx, workspaceId, 'learning.alert.view', {
        kind: 'FOLLOWUP_ALERTS',
        params: { count: students },
        link: '/w/{slug}/followup',
        groupKey: 'followup-alerts',
        count: students,
      });
    }
    return plan.open.length;
  }
}
