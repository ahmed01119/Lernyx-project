import { Injectable } from '@nestjs/common';
import type {
  HelpEvent,
  HelpMessage,
  HelpRequestDetail,
  HelpRequestSummary,
  HelpUpdates,
} from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { previewOf } from '../domain/help.js';
import type {
  TicketEventRow,
  TicketMessageRow,
  TicketRow,
} from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';

type Names = Map<string, { fullName: string }>;

/**
 * Turns request rows into what the student and the team see (M4.3). The team sees who holds a
 * request, its notes and its whole history; the student only the lines meant for them, unnamed.
 */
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
    const names = forTeam
      ? await this.names(
          tx,
          rows.flatMap((r) => [r.studentUserId, r.assigneeUserId]),
        )
      : (new Map() as Names);
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      about: r.about!,
      preview: previewOf(firsts.get(r.id)?.body ?? ''),
      workspace: workspaces.get(r.workspaceId)!,
      student: forTeam ? person(r.studentUserId, names) : null,
      assignee: forTeam && r.assigneeUserId ? person(r.assigneeUserId, names) : null,
      escalated: !!r.escalatedAt,
      messages: r.messageCount,
      lastAt: r.lastAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async detail(tx: Tx, row: TicketRow, forTeam: boolean): Promise<HelpRequestDetail> {
    const [summary] = await this.summaries(tx, [row], forTeam);
    return {
      ...summary,
      thread: await this.thread(tx, row.id, 0, forTeam),
      events: await this.events(tx, row.id, 0, forTeam),
      others: forTeam ? await this.repo.countOthers(tx, row) : 0,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByTimer: row.closedByTimer,
    };
  }

  /** The status, the holder, and what came after the reader's copy, for an open conversation. */
  async updates(
    tx: Tx,
    row: TicketRow,
    after: { messages: number; events: number },
    forTeam: boolean,
  ): Promise<HelpUpdates> {
    const names = forTeam && row.assigneeUserId ? await this.names(tx, [row.assigneeUserId]) : null;
    return {
      status: row.status,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByTimer: row.closedByTimer,
      messages: row.messageCount,
      thread: await this.thread(tx, row.id, after.messages, forTeam),
      events: await this.events(tx, row.id, after.events, forTeam),
      assignee: names && row.assigneeUserId ? person(row.assigneeUserId, names) : null,
      escalated: !!row.escalatedAt,
    };
  }

  /** The messages, also of a complaint (M6.4). */
  async thread(tx: Tx, ticketId: string, skip: number, forTeam: boolean): Promise<HelpMessage[]> {
    const messages = await this.repo.messages(tx, ticketId, skip, forTeam);
    const names = await this.names(
      tx,
      messages.map((m) => m.authorUserId),
    );
    return messages.map((m) => message(m, names.get(m.authorUserId)?.fullName ?? ''));
  }

  private async events(
    tx: Tx,
    ticketId: string,
    skip: number,
    forTeam: boolean,
  ): Promise<HelpEvent[]> {
    const rows = await this.repo.events(tx, ticketId, skip, !forTeam);
    const names = forTeam
      ? await this.names(
          tx,
          rows.flatMap((e) => [e.actorUserId, e.targetUserId]),
        )
      : (new Map() as Names);
    return rows.map((e) => event(e, forTeam ? names : null));
  }

  private names(tx: Tx, ids: (string | null)[]): Promise<Names> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    return wanted.length ? this.accounts.findMany(tx, wanted) : Promise.resolve(new Map() as Names);
  }
}

function person(id: string, names: Names): { id: string; name: string } {
  return { id, name: names.get(id)?.fullName ?? '' };
}

function message(m: TicketMessageRow, author: string): HelpMessage {
  return {
    id: m.id,
    fromTeam: m.fromTeam,
    ...(m.fromPlatform ? { fromPlatform: true } : {}),
    author,
    body: m.body,
    hasPicture: !!m.pictureRef,
    internal: m.internal,
    at: m.createdAt.toISOString(),
  };
}

/** The student gets the line with no names (`names` null). */
function event(e: TicketEventRow, names: Names | null): HelpEvent {
  const name = (id: string | null) => (names && id ? (names.get(id)?.fullName ?? '') : null);
  return {
    id: e.id,
    kind: e.kind,
    actor: name(e.actorUserId),
    target: name(e.targetUserId),
    at: e.createdAt.toISOString(),
  };
}
