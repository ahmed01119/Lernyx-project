import { Injectable } from '@nestjs/common';
import type { SafetyTab } from '@edu/shared';
import { and, asc, count, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import {
  type AssistantCaseRow,
  assistantCases,
  type AssistantConversationRow,
  assistantConversations,
} from './assistant.schema.js';

export interface CaseRow {
  conversation: AssistantConversationRow;
  workspace: { id: string; name: string };
  handled: AssistantCaseRow | null;
}

const FIELDS = {
  conversation: assistantConversations,
  workspace: { id: workspaces.id, name: workspaces.name },
  handled: assistantCases,
};

/** Conversations closed for safety across workspaces (D123). Runs in the platform scope. */
@Injectable()
export class CaseRepository {
  async list(
    tx: Tx,
    tab: SafetyTab,
    page: { limit: number; offset: number },
  ): Promise<{ rows: CaseRow[]; total: number }> {
    const rows = await tx
      .select(FIELDS)
      .from(assistantConversations)
      .innerJoin(workspaces, eq(workspaces.id, assistantConversations.workspaceId))
      .leftJoin(assistantCases, eq(assistantCases.conversationId, assistantConversations.id))
      .where(inTab(tab))
      // Whoever waits longest first.
      .orderBy(
        tab === 'NEW' ? asc(assistantConversations.closedAt) : desc(assistantCases.handledAt),
        asc(assistantConversations.id),
      )
      .limit(page.limit)
      .offset(page.offset);
    return { rows, total: await this.count(tx, tab) };
  }

  async count(tx: Tx, tab: SafetyTab): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(assistantConversations)
      .leftJoin(assistantCases, eq(assistantCases.conversationId, assistantConversations.id))
      .where(inTab(tab));
    return row?.n ?? 0;
  }

  async find(tx: Tx, id: string): Promise<CaseRow | undefined> {
    const [row] = await tx
      .select(FIELDS)
      .from(assistantConversations)
      .innerJoin(workspaces, eq(workspaces.id, assistantConversations.workspaceId))
      .leftJoin(assistantCases, eq(assistantCases.conversationId, assistantConversations.id))
      .where(and(eq(assistantConversations.id, id), isNotNull(assistantConversations.concern)));
    return row;
  }

  /** False when the owner could see it already. */
  async show(tx: Tx, id: string): Promise<boolean> {
    const rows = await tx
      .update(assistantConversations)
      .set({ held: false })
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.held, true)))
      .returning({ id: assistantConversations.id });
    return rows.length > 0;
  }

  /** Written again, the note takes the place of the one before. */
  async handle(tx: Tx, conversationId: string, note: string, byUserId: string): Promise<void> {
    const set = { note, handledByUserId: byUserId };
    await tx
      .insert(assistantCases)
      .values({ conversationId, ...set })
      .onConflictDoUpdate({ target: assistantCases.conversationId, set });
  }
}

const inTab = (tab: SafetyTab) =>
  and(
    isNotNull(assistantConversations.concern),
    (tab === 'NEW' ? isNull : isNotNull)(assistantCases.conversationId),
  );
