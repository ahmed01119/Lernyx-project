import { Inject, Injectable } from '@nestjs/common';
import { cairoToday } from '@edu/shared';
import { and, count, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import {
  type AiFeature,
  aiSettings,
  aiUsage,
  type AiUsageRow,
} from '../infrastructure/ai.schema.js';

/** A run somebody waits for is over by now; one still open was cut off. */
const CUT_OFF_MS = 10 * 60_000;

const SWITCH = {
  FAQ: 'faqDrafts',
  SUMMARY: 'studentSummaries',
  QUESTIONS: 'questionDrafts',
  REPLIES: 'replyDrafts',
  ASSISTANT: 'studentAssistant',
} as const;

export interface AiRun {
  workspaceId: string;
  feature: AiFeature;
  model: string;
  /** The most it can cost. */
  costMicros: number;
  /** One open run for each. */
  subject?: string;
  ticketIds?: string[];
  /** The most runs of this kind in a month for the workspace. */
  perMonth?: number;
}

/** BUDGET: the platform's month for this kind is spent. MONTH: the workspace's runs are. OPEN: it is under way. */
export type AiRefusal = 'BUDGET' | 'MONTH' | 'OPEN';

/**
 * The owners' switches, and what AI costs (M10, D119 to D122). Every run is saved here, with the
 * most it can cost, before anything is sent.
 */
@Injectable()
export class AiLedger {
  constructor(
    private readonly database: DatabaseService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** For all workspaces together, in a month. The student's assistant has a limit of its own. */
  limitUsd(feature: AiFeature): number {
    return feature === 'ASSISTANT'
      ? this.env.AI_ASSISTANT_MONTHLY_LIMIT_USD
      : this.env.AI_MONTHLY_LIMIT_USD;
  }

  /** The platform opened the student's assistant (M10.4). Until then nobody is offered it. */
  get assistantOpen(): boolean {
    return this.env.AI_MODE !== 'off' && this.env.AI_STUDENT_ASSISTANT === 'on';
  }

  async isOn(tx: Tx, workspaceId: string, feature: AiFeature): Promise<boolean> {
    const [row] = await tx
      .select({ on: aiSettings[SWITCH[feature]] })
      .from(aiSettings)
      .where(eq(aiSettings.workspaceId, workspaceId));
    return row?.on ?? false;
  }

  async turn(
    tx: Tx,
    workspaceId: string,
    feature: AiFeature,
    on: boolean,
    userId: string,
  ): Promise<void> {
    const set = { [SWITCH[feature]]: on, changedByUserId: userId };
    await tx
      .insert(aiSettings)
      .values({ workspaceId, changedByUserId: userId, [SWITCH[feature]]: on })
      .onConflictDoUpdate({ target: aiSettings.workspaceId, set });
  }

  /** The workspace's runs this month that cost something, those under way included. */
  async usedThisMonth(
    tx: Tx,
    workspaceId: string,
    feature: AiFeature,
    now = new Date(),
  ): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(aiUsage)
      .where(
        and(
          eq(aiUsage.workspaceId, workspaceId),
          eq(aiUsage.feature, feature),
          gt(aiUsage.createdAt, monthOf(now)),
          gt(aiUsage.costMicros, 0),
        ),
      );
    return row?.n ?? 0;
  }

  /**
   * Saves a run before it is sent, within the month's limits. One at a time across the platform,
   * so that two asked for together never pass a limit. In a transaction of its own.
   */
  async reserve(run: AiRun, now = new Date()): Promise<{ id: string } | { refused: AiRefusal }> {
    const { workspaceId, feature, model, costMicros, subject = '', ticketIds = [] } = run;
    return this.database.transaction(
      async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai-ledger', 0))`);
        if (subject) {
          await tx
            .update(aiUsage)
            .set({ state: 'FAILED', error: 'cut_off', finishedAt: now })
            .where(
              and(
                eq(aiUsage.workspaceId, workspaceId),
                eq(aiUsage.feature, feature),
                eq(aiUsage.subject, subject),
                inArray(aiUsage.state, ['SENDING', 'SENT']),
                lt(aiUsage.createdAt, new Date(now.getTime() - CUT_OFF_MS)),
              ),
            );
        }
        if (
          run.perMonth !== undefined &&
          (await this.usedThisMonth(tx, workspaceId, feature, now)) >= run.perMonth
        ) {
          return { refused: 'MONTH' as const };
        }
        const [spent] = await tx
          .select({ sum: sql<string | null>`sum(${aiUsage.costMicros})` })
          .from(aiUsage)
          .where(
            and(
              gt(aiUsage.createdAt, monthOf(now)),
              feature === 'ASSISTANT'
                ? eq(aiUsage.feature, 'ASSISTANT')
                : ne(aiUsage.feature, 'ASSISTANT'),
            ),
          );
        if (Number(spent?.sum ?? 0) + costMicros > this.limitUsd(feature) * 1_000_000) {
          return { refused: 'BUDGET' as const };
        }
        const [row] = await tx
          .insert(aiUsage)
          .values({ workspaceId, feature, model, costMicros, subject, ticketIds })
          .onConflictDoNothing()
          .returning({ id: aiUsage.id });
        return row ? { id: row.id } : { refused: 'OPEN' as const };
      },
      { platformAdmin: true },
    );
  }

  async update(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        AiUsageRow,
        | 'state'
        | 'providerRef'
        | 'results'
        | 'inputTokens'
        | 'outputTokens'
        | 'costMicros'
        | 'error'
        | 'finishedAt'
      >
    >,
  ): Promise<void> {
    await tx.update(aiUsage).set(data).where(eq(aiUsage.id, id));
  }
}

/** When the month began in Cairo. */
const monthOf = (now: Date) => new Date(`${cairoToday(now).slice(0, 7)}-01T00:00:00+02:00`);
