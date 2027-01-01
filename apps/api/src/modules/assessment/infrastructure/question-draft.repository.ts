import { Injectable } from '@nestjs/common';
import { and, desc, eq, lt } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type QuestionDraftRow, questionDrafts } from './exam.schema.js';

export interface DraftOwner {
  workspaceId: string;
  userId: string;
}

/** Questions drafted with AI (M10.3a). Runs in the caller's transaction, for one member. */
@Injectable()
export class QuestionDraftRepository {
  /** Newest first. */
  async list(tx: Tx, owner: DraftOwner): Promise<QuestionDraftRow[]> {
    return tx.select().from(questionDrafts).where(ownedBy(owner)).orderBy(desc(questionDrafts.id));
  }

  async insert(
    tx: Tx,
    { workspaceId, userId }: DraftOwner,
    drafts: Pick<
      QuestionDraftRow,
      'gradeLevelId' | 'subjectId' | 'topic' | 'difficulty' | 'question'
    >[],
  ): Promise<void> {
    await tx
      .insert(questionDrafts)
      .values(drafts.map((d) => ({ ...d, workspaceId, createdByUserId: userId })));
  }

  /** Whether there was one to delete: of two at once, one finds it. */
  async remove(tx: Tx, owner: DraftOwner, id: string): Promise<boolean> {
    const rows = await tx
      .delete(questionDrafts)
      .where(and(ownedBy(owner), eq(questionDrafts.id, id)))
      .returning({ id: questionDrafts.id });
    return rows.length > 0;
  }

  /** Across workspaces, in the platform scope. */
  async removeBefore(tx: Tx, before: Date): Promise<number> {
    const rows = await tx
      .delete(questionDrafts)
      .where(lt(questionDrafts.createdAt, before))
      .returning({ id: questionDrafts.id });
    return rows.length;
  }
}

const ownedBy = ({ workspaceId, userId }: DraftOwner) =>
  and(eq(questionDrafts.workspaceId, workspaceId), eq(questionDrafts.createdByUserId, userId));
