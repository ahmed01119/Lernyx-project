import { Injectable } from '@nestjs/common';
import type { HelpMessage, HelpRequestDetail, HelpRequestSummary, HelpUpdates } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { previewOf } from '../domain/help.js';
import type { TicketMessageRow, TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';

/** Turns request rows into what the student and the team see (M4.3). */
@Injectable()
export class HelpView {
  constructor(
    private readonly repo: TicketRepository,
    private readonly items: OutlineItems,
    private readonly accounts: AccountDirectory,
  ) {}

  async summaries(tx: Tx, rows: TicketRow[], forTeam: boolean): Promise<HelpRequestSummary[]> {
    const firsts = await this.repo.firstMessages(
      tx,
      rows.map((r) => r.id),
    );
    const workspaces = new Map<string, { slug: string; name: string }>();
    for (const id of new Set(rows.map((r) => r.workspaceId))) {
      const w = await this.items.workspaceById(tx, id);
      workspaces.set(id, { slug: w?.slug ?? '', name: w?.name ?? '' });
    }
    const students = forTeam
      ? await this.accounts.findMany(tx, [...new Set(rows.map((r) => r.studentUserId))])
      : new Map<string, { fullName: string }>();
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      about: r.about,
      preview: previewOf(firsts.get(r.id)?.body ?? ''),
      workspace: workspaces.get(r.workspaceId)!,
      student: forTeam
        ? { id: r.studentUserId, name: students.get(r.studentUserId)?.fullName ?? '' }
        : null,
      messages: r.messageCount,
      lastAt: r.lastAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async detail(tx: Tx, row: TicketRow, forTeam: boolean): Promise<HelpRequestDetail> {
    const [summary] = await this.summaries(tx, [row], forTeam);
    return {
      ...summary,
      thread: await this.thread(tx, row.id, 0),
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByTimer: row.closedByTimer,
    };
  }

  /** The status and the messages after the first `after`, for an open conversation. */
  async updates(tx: Tx, row: TicketRow, after: number): Promise<HelpUpdates> {
    return {
      status: row.status,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByTimer: row.closedByTimer,
      messages: row.messageCount,
      thread: row.messageCount > after ? await this.thread(tx, row.id, after) : [],
    };
  }

  private async thread(tx: Tx, ticketId: string, skip: number): Promise<HelpMessage[]> {
    const messages = await this.repo.messages(tx, ticketId, skip);
    const authors = await this.accounts.findMany(tx, [
      ...new Set(messages.map((m) => m.authorUserId)),
    ]);
    return messages.map((m) => this.message(m, authors.get(m.authorUserId)?.fullName ?? ''));
  }

  private message(m: TicketMessageRow, author: string): HelpMessage {
    return {
      id: m.id,
      fromTeam: m.fromTeam,
      author,
      body: m.body,
      hasPicture: !!m.pictureRef,
      at: m.createdAt.toISOString(),
    };
  }
}
